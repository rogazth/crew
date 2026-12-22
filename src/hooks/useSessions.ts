import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { rememberBots } from '../lib/botNames';
import { sessionDraftKey } from '../lib/drafts';
import { dispose, onSessionPatch, reconcile, rememberSessions } from '../lib/turnRuntime';
import { client } from '../lib/client';
import * as api from '../lib/api';
import { applyUpdated, editQueue, editRegistry, inOrder, withListed, type SessionChange } from '../lib/sessionList';
import { keptSessions, LOCAL, machineOfSession, newIdOf } from '../lib/client/registry';
import { showToast } from '../lib/toasts';
import { reloadBotFaces } from './useBotFaces';
import { drafts } from './useDraft';
import { useWorkspaceMachines } from './useEnvLinks';
import type { CentralJoinPair, Greet, SessionCreated, SessionsDeleted, SessionUpdated } from '../lib/protocol';
import type { Autonomy, Session, SessionKind, SessionStatus } from '../lib/types';

type CreateInput = {
  name: string;
  provider: string;
  model: string;
  /** Left out, the CLI's own. */
  effort?: string;
  /** Codex's service tier. Left out, the CLI's own. */
  serviceTier?: string;
  description: string;
  autonomy: Autonomy;
  /** The worktree it runs in; left out, the workspace folder. */
  worktree?: string | null;
  /** A bot the user just made speaks first. */
  greet?: Greet;
};

type Registry = Record<string, Session[]>;

const NONE: Session[] = [];

/** A list that did not load is asked for again, each wait twice the last, up to the longest. */
const RETRY_MS = 1000;
const RETRY_MAX_MS = 30_000;

const askedKey = (envId: string, workspaceId: string) => `${envId}\0${workspaceId}`;
const orderKey = (workspaceId: string) => `session_order:${workspaceId}`;

/** The toast of a change the daemon did not take. */
export function showFailure(title: string, failure: unknown): void {
  showToast({ title, body: failure instanceof Error ? failure.message : String(failure), source: 'error', target: null });
}

/** Sessions heard of, each added to its workspace's list if that is loaded and lacks it. */
function withHeard(registry: Registry, sessions: Session[]): Registry {
  let next = registry;
  for (const session of sessions) {
    const list = next[session.workspaceId];
    if (!list || list.some((s) => s.id === session.id)) continue;
    next = { ...next, [session.workspaceId]: [...list, session] };
  }
  return next;
}

/** The sessions of `from` are `into`'s now. */
function joinedInto(registry: Registry, from: string, into: string): Registry {
  const { [from]: moved, ...rest } = registry;
  if (!moved) return registry;
  const there = rest[into];
  // Never shown here: its own are asked for with these when it is.
  if (!there) return { ...rest, [into]: moved.map((session) => ({ ...session, workspaceId: into })) };
  const known = new Set(there.map((session) => session.id));
  return { ...rest, [into]: [...there, ...moved.flatMap((session) => (known.has(session.id) ? [] : [{ ...session, workspaceId: into }]))] };
}

/**
 * The sessions of every workspace this window has shown. Panes of a hidden
 * workspace stay mounted, so their rows have to stay readable too.
 */
export function useSessions(workspaceId: string | null) {
  const [registry, setRegistry] = useState<Registry>({});
  /** Whose sessions were asked for, a machine and a workspace at a time. */
  const asked = useRef(new Set<string>());
  // Every window hears of a session as the daemon makes it, this one too. While
  // this window makes one, what it hears waits: its own lands once `settle` has.
  const making = useRef(0);
  const heard = useRef<Session[]>([]);

  const failures = useRef(new Map<string, number>());
  const [retry, setRetry] = useState(0);
  const [failure, setFailure] = useState<{ wait: number } | null>(null);
  /** The order of a workspace whose sessions are on several machines: none of them knows the others'. */
  const [orders, setOrders] = useState<Record<string, string[]>>({});

  const machines = useWorkspaceMachines(workspaceId);
  useEffect(() => {
    const id = workspaceId;
    if (!id) return;
    const rank = new Map(machines.map(({ envId }, at) => [envId, at]));
    const rankOf = (session: string) => rank.get(machineOfSession(session) ?? LOCAL) ?? 0;
    const land = (list: Session[], gone: ReadonlySet<string>) => {
      // Before the render that shows them, not in an effect after it: a tool
      // row painted with an empty map keeps its uuid for the life of the mount.
      rememberBots(list);
      setRegistry((prev) => {
        const next = { ...prev, [id]: withListed(prev[id] ?? [], list, gone, rankOf) };
        // The id this workspace had until its list was shared: the same sessions.
        for (const was of Object.keys(prev)) if (newIdOf(was) === id) delete next[was];
        return next;
      });
    };
    for (const { envId, up } of machines) {
      const key = askedKey(envId, id);
      if (!up) {
        // Off: what it had, and it is asked again once it is back.
        if (asked.current.has(key)) asked.current.delete(key);
        else land(keptSessions(envId, id), new Set());
        continue;
      }
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      // What it had before this answer and the answer doesn't name was deleted; one made meanwhile is new.
      const had = keptSessions(envId, id).map((session) => session.id);
      void api
        .listSessionsOn(id, envId)
        .then(reconcile)
        .then((list) => {
          failures.current.delete(key);
          const named = new Set(list.map((session) => session.id));
          land(list, new Set(had.filter((session) => !named.has(session))));
        })
        .catch(() => {
          asked.current.delete(key);
          const failed = failures.current.get(key) ?? 0;
          failures.current.set(key, failed + 1);
          setFailure({ wait: Math.min(RETRY_MS * 2 ** failed, RETRY_MAX_MS) });
        });
    }
  }, [machines, retry, workspaceId]);

  const several = machines.length > 1;
  useEffect(() => {
    if (!workspaceId || !several) return;
    let cancelled = false;
    void api
      .stateGet(orderKey(workspaceId))
      .then((raw) => {
        const ids: unknown = JSON.parse(raw ?? "null");
        if (!cancelled && Array.isArray(ids)) setOrders((prev) => (prev[workspaceId] ? prev : { ...prev, [workspaceId]: ids as string[] }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [several, workspaceId]);

  // Two workspaces are one: the rows go along at once, and the machine that says so is asked for its whole list.
  useEffect(() => {
    const off = client.on('workspaces-joined', (payload, env) => {
      const { from, into } = payload as CentralJoinPair;
      setRegistry((prev) => joinedInto(prev, from, into));
      asked.current.delete(askedKey(env, from));
      asked.current.delete(askedKey(env, into));
      setRetry((n) => n + 1);
    });
    return () => off();
  }, []);

  // Asks again in a while, for whatever is on screen then.
  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setRetry((n) => n + 1), failure.wait);
    return () => clearTimeout(timer);
  }, [failure]);

  const all = useMemo(() => Object.values(registry).flat(), [registry]);

  // The backstop, for the ways a session is made or renamed that do not go
  // through the load above.
  useEffect(() => rememberBots(all), [all]);
  useEffect(() => rememberSessions(all), [all]);

  // What the daemon's events change lands once per window: a burst of sessions
  // finishing together is one render of the list, not one for each.
  const edits = useMemo(() => editQueue((batch) => setRegistry((prev) => editRegistry(prev, batch))), []);
  useEffect(() => () => edits.cancel(), [edits]);

  /** A session is edited by id, whichever workspace holds it; what is waiting goes first, so the order holds. */
  const patchSession = useCallback((id: string, change: SessionChange) => edits.push(id, change, true), [edits]);

  // The turn runtime keeps going while a tab is closed; its status and resume
  // id land here, whichever workspace is showing.
  useEffect(
    () => onSessionPatch((id, patch) => edits.push(id, (session) => ({ ...session, ...patch }))),
    [edits],
  );

  const goneListeners = useRef(new Set<(ids: string[]) => void>());
  /** Hears of the sessions the daemon let go on its own, in the same render that drops their rows. */
  const onGone = useCallback((listener: (ids: string[]) => void) => {
    goneListeners.current.add(listener);
    return () => void goneListeners.current.delete(listener);
  }, []);

  /**
   * The daemon already deleted these, with their worktree or for their age; the list lets them go.
   * So does what was being written to each: drafts are kept on this Mac, which a session on another
   * machine cannot clear.
   */
  const forget = useCallback((ids: string[]) => {
    const gone = new Set(ids);
    for (const id of ids) {
      drafts.forget(sessionDraftKey(id));
      dispose(id);
    }
    for (const listener of goneListeners.current) listener(ids);
    setRegistry((prev) => {
      let changed = false;
      const next: Registry = {};
      for (const [workspace, list] of Object.entries(prev)) {
        const kept = list.filter((s) => !gone.has(s.id));
        next[workspace] = kept;
        if (kept.length !== list.length) changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  // Settings keeps sessions only so long; the daemon lets the old ones go on its own.
  useEffect(() => {
    const unsubscribe = client.on('sessions-deleted', (payload) => {
      forget((payload as SessionsDeleted).ids);
    });
    return () => unsubscribe();
  }, [forget]);

  useEffect(() => {
    const unsubscribe = client.on('session-created', (payload) => {
      const created = payload as SessionCreated;
      const session = created.session as unknown as Session;
      // One split off a terminal comes with the face the terminal showed.
      reloadBotFaces();
      if (making.current > 0) heard.current.push(session);
      else setRegistry((prev) => withHeard(prev, [session]));
    });
    // A session its provider named comes back renamed, a Claude terminal that
    // moved to a new conversation renamed and rebound; a bot that rewrote its
    // description comes back with it.
    const unsubscribeUpdated = client.on('session-updated', (payload) => {
      const row = (payload as SessionUpdated).session as unknown as Session;
      edits.push(row.id, (session) => applyUpdated(session, row));
    });
    return () => {
      unsubscribe();
      unsubscribeUpdated();
    };
  }, [edits]);

  // `settle` lets a caller hold the list back so the row and its sheet land together. `envId` is the
  // machine it runs on; left out, the one the workspace is worked on.
  const create = useCallback(
    async (kind: SessionKind, input: CreateInput, settle?: Promise<unknown>, envId?: string) => {
      if (!workspaceId) return null;
      making.current += 1;
      let session: Session | null = null;
      try {
        session = await api.createSession(workspaceId, kind, input, envId);
        await settle;
      } finally {
        making.current -= 1;
        const made = session;
        const rest = making.current === 0 ? heard.current.splice(0) : [];
        setRegistry((prev) => {
          const list = prev[workspaceId] ?? [];
          const next = made && !list.some((s) => s.id === made.id) ? { ...prev, [workspaceId]: [...list, made] } : prev;
          return withHeard(next, rest);
        });
      }
      return session;
    },
    [workspaceId],
  );

  const remove = useCallback(async (id: string) => {
    await api.deleteSession(id);
    dispose(id);
    drafts.forget(sessionDraftKey(id));
    setRegistry((prev) => {
      const entry = Object.entries(prev).find(([, list]) => list.some((s) => s.id === id));
      if (!entry) return prev;
      const [workspace, list] = entry;
      return { ...prev, [workspace]: list.filter((s) => s.id !== id) };
    });
  }, []);

  const rename = useCallback(
    async (id: string, name: string) => {
      try {
        await api.renameSession(id, name);
      } catch (failure) {
        showFailure('Could not rename', failure);
        return;
      }
      patchSession(id, (session) => ({ ...session, name }));
    },
    [patchSession],
  );

  // The latest drag of each workspace: only its refusal puts an order back.
  const drags = useRef(new Map<string, number>());

  const reorder = useCallback(
    (ids: string[]) => {
      if (ids.length === 0 || !workspaceId) return;
      const before = (registry[workspaceId] ?? NONE).map((session) => session.id);
      setRegistry((prev) => {
        const list = prev[workspaceId];
        if (!list) return prev;
        const kind = list.find((session) => session.id === ids[0])?.kind;
        if (!kind) return prev;
        const group = ids
          .map((id) => list.find((session) => session.id === id))
          .filter((session): session is Session => session !== undefined);
        const bots = kind === 'bot' ? group : list.filter((session) => session.kind === 'bot');
        const terminals =
          kind === 'terminal' ? group : list.filter((session) => session.kind === 'terminal');
        // Children are listed under whoever started them, and move with nothing.
        const children = list.filter((session) => session.kind === 'child');
        return { ...prev, [workspaceId]: [...bots, ...terminals, ...children] };
      });
      if (several) {
        const moved = new Set(ids);
        const group = [...ids];
        // The dragged ones take their own seats again in the new order; the rest keep theirs.
        const next = inOrder(registry[workspaceId] ?? NONE, orders[workspaceId]).map((session) =>
          moved.has(session.id) ? (group.shift() ?? session.id) : session.id,
        );
        setOrders((prev) => ({ ...prev, [workspaceId]: next }));
        void api.stateSet(orderKey(workspaceId), JSON.stringify(next)).catch(() => {});
      }
      const drag = (drags.current.get(workspaceId) ?? 0) + 1;
      drags.current.set(workspaceId, drag);
      api.reorderSessions(ids).catch((failure: unknown) => {
        showFailure('Could not save the new order', failure);
        if (drags.current.get(workspaceId) !== drag) return;
        setRegistry((prev) => {
          const list = prev[workspaceId];
          if (!list) return prev;
          // One made since has no place in the old order: it stays at the end.
          const at = (session: Session) => (before.includes(session.id) ? before.indexOf(session.id) : before.length);
          return { ...prev, [workspaceId]: [...list].sort((a, b) => at(a) - at(b)) };
        });
      });
    },
    [orders, registry, several, workspaceId],
  );

  const update = useCallback(
    async (id: string, input: CreateInput & { notifications: boolean }, settle?: Promise<unknown>) => {
      await api.updateSession(id, input);
      await settle;
      patchSession(id, (session) => ({ ...session, ...input }));
    },
    [patchSession],
  );

  /** Terminals report through here; bot and child sessions are written by the runtime. */
  const setStatus = useCallback(
    (id: string, status: SessionStatus) => {
      // The daemon stamps the row as it stores the status; the list keeps pace.
      patchSession(id, (session) => ({ ...session, status, updatedAt: Date.now() }));
      void api.setSessionStatus(id, status).catch(() => {});
    },
    [patchSession],
  );

  /** The workspace was removed; the daemon dropped its sessions with it. */
  const dropWorkspace = useCallback((id: string) => {
    for (const key of [...asked.current]) if (key.endsWith(`\0${id}`)) asked.current.delete(key);
    for (const key of [...failures.current.keys()]) if (key.endsWith(`\0${id}`)) failures.current.delete(key);
    setRegistry((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const held = (workspaceId ? registry[workspaceId] : undefined) ?? NONE;
  const order = workspaceId && several ? orders[workspaceId] : undefined;
  const sessions = useMemo(() => inOrder(held, order), [held, order]);
  return { sessions, all, create, update, rename, remove, forget, onGone, reorder, setStatus, dropWorkspace };
}
