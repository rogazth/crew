import { create } from "zustand";
import { client } from "../lib/client";
import { envsOf, everyoneListed, keptSessions, newIdOf, onConnected, subscribeLinks } from "../lib/client/registry";
import type { CentralJoinPair, SessionCreated, SessionsDeleted, SessionStatusEvent, SessionTurnEvent, SessionUpdated } from "../lib/protocol";
import { reloader, type Reloader } from "../lib/reloader";
import { saysNothing } from "../lib/newSession";
import type { Session, SessionStatus } from "../lib/types";
import { arrange, loudest, sameList, type Arranged, type Light } from "./arrange";
import { machineAnswers } from "./machineAnswers";
import { isAwaited, isHidden, unsaidNow, useUnsaid } from "./unsaid";

type Rows = Record<string, Session>;

type Sessions = {
  /** Every session of each workspace shown so far. A row draws from its own entry, so one that changes draws alone. */
  rows: Rows;
  /** By workspace, as the sidebar lists it; missing until its first list lands. */
  lists: Record<string, Pick<Arranged, "bots" | "sessions">>;
  lights: Record<string, Light>;
  /** The workspaces whose machines have all said what they have: a chat that is not in `rows` is on none of them. */
  whole: Record<string, boolean>;
};

export const useSessions = create<Sessions>()(() => ({ rows: {}, lists: {}, lights: {}, whole: {} }));

/** What goes on in a workspace: the loudest of its chats' lights. Of one whose chats are not listed yet, nothing. */
export function workspaceLight({ lists, lights }: Sessions, id: string): Light | undefined {
  const list = lists[id];
  return list && loudest([...list.bots, ...list.sessions].map((chat) => lights[chat]));
}

type Change = (row: Session) => Session;
type Edit = { id: string; change: Change };

/** What a machine said since a list was asked of it. The answer may be from before, so it goes on top. */
type Since = { edits: Edit[]; made: Session[]; gone: Set<string> };

/** A workspace's sessions on one machine. */
type Source = {
  workspaceId: string;
  envId: string;
  /** The sessions it has, in its own order. */
  ids: string[];
  /** None while the machine is off: what it had stays on screen. */
  reader: Reloader | null;
  /** It has said them since it was last reached. */
  listed: boolean;
  since: Since | null;
};

const sources = new Map<string, Source>();
const keyOf = (workspaceId: string, envId: string) => `${envId}\0${workspaceId}`;

/** The workspace's sources, in the order its machines come: the machines' lists follow one another in it. */
const sourcesOf = (workspaceId: string) => envsOf(workspaceId).flatMap((envId) => sources.get(keyOf(workspaceId, envId)) ?? []);

const goneListeners = new Set<(ids: ReadonlySet<string>) => void>();
const wholeListeners = new Set<(workspaceId: string, ids: ReadonlySet<string>) => void>();
const lostListeners = new Set<(ids: readonly string[]) => void>();

/** Hears of the sessions that no longer exist. */
export function onSessionsGone(listener: (ids: ReadonlySet<string>) => void) {
  goneListeners.add(listener);
}

/** Hears every session a workspace has, once each machine there is has said its own: one that is not there does not exist. */
export function onSessionsWhole(listener: (workspaceId: string, ids: ReadonlySet<string>) => void) {
  wholeListeners.add(listener);
}

/** Hears of the sessions of this window's that nothing was said in and their machine no longer has: it deletes such as it starts. Their rows stay. */
export function onSessionsLost(listener: (ids: readonly string[]) => void) {
  lostListeners.add(listener);
}

/** A session nothing was said in is only in its own tab, also one just made that this window does not know as its own yet. A bot comes to
 *  the list with its face, once whoever made it here has given it. */
const isListed = (row: Session, envId: string, held: readonly string[]) =>
  !isHidden(row.id) && !(isAwaited(row.workspaceId, envId, row.name) && (row.kind === "bot" || saysNothing(row)) && !unsaidNow(row.id) && !held.includes(row.id));

/** Puts `rows` in place, and arranges again only the workspaces named. */
function commit(rows: Rows, workspaces: Iterable<string>) {
  const { lists, lights } = useSessions.getState();
  const next = { rows, lists: { ...lists }, lights: { ...lights } };
  for (const id of workspaces) {
    const held = next.lists[id];
    const shown = [...(held?.bots ?? []), ...(held?.sessions ?? [])];
    const mine = inSavedOrder(
      id,
      sourcesOf(id).flatMap(({ ids, envId }) => ids.flatMap((session) => (rows[session] && isListed(rows[session], envId, shown) ? rows[session] : []))),
    );
    const { bots, sessions, lights: lit } = arrange(mine);
    const list = { bots: sameList(held?.bots, bots), sessions: sameList(held?.sessions, sessions) };
    if (!held || list.bots !== held.bots || list.sessions !== held.sessions) next.lists[id] = list;
    for (const row of mine) delete next.lights[row.id];
    Object.assign(next.lights, lit);
  }
  useSessions.setState(next);
}

/** The order kept for a workspace on several machines, by session: none of them knows the others'. */
const orders = new Map<string, ReadonlyMap<string, number>>();
const orderKey = (workspaceId: string) => `session_order:${workspaceId}`;

function inSavedOrder(workspaceId: string, rows: Session[]): Session[] {
  const order = orders.get(workspaceId);
  if (!order?.size) return rows;
  const at = (row: Session) => order.get(row.id) ?? order.size;
  return rows.toSorted((a, b) => at(a) - at(b));
}

async function readOrder(workspaceId: string) {
  if (orders.has(workspaceId) || envsOf(workspaceId).length < 2) return;
  orders.set(workspaceId, new Map());
  const none = orders.get(workspaceId);
  const raw = await client.request<string | null>("state_get", { key: orderKey(workspaceId) }).catch(() => null);
  const ids: unknown = JSON.parse(raw ?? "null");
  // Put in order meanwhile, what was kept is old.
  if (!Array.isArray(ids) || orders.get(workspaceId) !== none) return;
  orders.set(workspaceId, new Map((ids as string[]).map((id, at) => [id, at])));
  const { rows, lists } = useSessions.getState();
  if (lists[workspaceId]) commit(rows, [workspaceId]);
}

/** Puts a workspace's bots in this order. Each machine keeps the order of its own, and with several this one keeps the whole. */
export async function orderBots(workspaceId: string, ids: readonly string[]) {
  const place = new Map(ids.map((id, at) => [id, at]));
  const { rows, lists } = useSessions.getState();
  if (lists[workspaceId]?.bots.join() === ids.join()) return;
  const all = sourcesOf(workspaceId);
  const at = (id: string) => place.get(id) ?? place.size;
  for (const source of all) source.ids = source.ids.toSorted((a, b) => at(a) - at(b));
  if (all.length > 1) orders.set(workspaceId, place);
  commit(rows, [workspaceId]);

  const keeps = all.map(({ envId, ids: own }) => client.request("session_reorder", { ids: own.filter((id) => place.has(id)) }, envId));
  if (all.length > 1) keeps.push(client.request("state_set", { key: orderKey(workspaceId), value: JSON.stringify(ids) }));
  await Promise.allSettled(keeps);
  // What was kept, or the order there was if it could not be. A list asked for before this must not land after it.
  for (const source of all) source.reader?.load();
}

/** The chats that wait for leave to use the person's browser: crewd does not count it in their status. */
let asking: ReadonlySet<string> = new Set();
const marked = (row: Session): Session => (asking.has(row.id) === Boolean(row.asksBrowser) ? row : { ...row, asksBrowser: asking.has(row.id) });

export function setAsking(ids: ReadonlySet<string>) {
  const changed = [...new Set([...asking, ...ids])].filter((id) => asking.has(id) !== ids.has(id));
  asking = ids;
  if (changed.length === 0) return;
  flush();
  const rows = { ...useSessions.getState().rows };
  const touched = applied(rows, changed.map((id) => ({ id, change: marked })));
  if (touched.size > 0) commit(rows, touched);
}

/** What the daemon's events change lands together, at most once per window: a burst of sessions is one draw, not one each. */
const EDIT_WINDOW_MS = 80;
let waiting: Edit[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function edit(envId: string, id: string, change: Change) {
  for (const source of sources.values()) if (source.envId === envId) source.since?.edits.push({ id, change });
  waiting.push({ id, change });
  timer ??= setTimeout(flush, EDIT_WINDOW_MS);
}

function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  const edits = waiting;
  waiting = [];
  const rows = { ...useSessions.getState().rows };
  const touched = applied(rows, edits);
  if (touched.size > 0) commit(rows, touched);
}

/** Edits `rows` in place, and says whose workspaces they are. */
function applied(rows: Rows, edits: readonly Edit[]): Set<string> {
  const touched = new Set<string>();
  for (const { id, change } of edits) {
    const row = rows[id];
    if (!row) continue;
    rows[id] = change(row);
    touched.add(row.workspaceId);
  }
  return touched;
}

const answers = (envId: string) => machineAnswers(envId) === "yes";

/** Lists a workspace's sessions from each machine that has it, and keeps them current from then on. */
export function watchSessions(workspaceId: string) {
  const envs = envsOf(workspaceId);
  void readOrder(workspaceId);
  for (const [key, source] of sources) {
    if (source.workspaceId !== workspaceId || envs.includes(source.envId)) continue;
    // The workspace is not on that machine any more.
    source.reader?.stop();
    sources.delete(key);
    commit(useSessions.getState().rows, [workspaceId]);
  }
  for (const envId of envs) {
    const key = keyOf(workspaceId, envId);
    let source = sources.get(key);
    if (!source) {
      source = { workspaceId, envId, ids: [], reader: null, listed: false, since: null };
      sources.set(key, source);
      setWhole(workspaceId, false);
      // Off since the window opened: what it had the last time it was on.
      if (!answers(envId)) restore(source);
    }
    if (answers(envId)) {
      if (!source.reader) read(source);
    } else {
      source.reader?.stop();
      source.reader = null;
      source.since = null;
    }
  }
}

/** Settles once a machine has said which chats it has in those workspaces, or after a while without it. */
export function untilListed(workspaceIds: readonly string[], envId: string, patience = 3_000): Promise<void> {
  const known = () => workspaceIds.every((id) => !envsOf(id).includes(envId) || sources.get(keyOf(id, envId))?.listed);
  if (known()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      off();
      clearTimeout(timer);
      resolve();
    };
    const off = useSessions.subscribe(() => known() && done());
    const timer = setTimeout(done, patience);
  });
}

function restore(source: Source) {
  const list = keptSessions(source.envId, source.workspaceId);
  source.ids = list.map((row) => row.id);
  const rows = { ...useSessions.getState().rows };
  for (const row of list) rows[row.id] ??= row;
  commit(rows, [source.workspaceId]);
}

function read(source: Source) {
  const { workspaceId, envId } = source;
  source.listed = false;
  source.reader = reloader(
    async () => {
      const since: Since = { edits: [], made: [], gone: new Set() };
      source.since = since;
      return { since, list: await client.request<Session[]>("session_list", { workspaceId }, envId) };
    },
    {
      loaded: ({ list, since }) => {
        source.since = null;
        land(source, list, since);
      },
      failed: () => {
        source.since = null;
      },
    },
  );
  source.reader.load();
}

function setWhole(workspaceId: string, is: boolean) {
  if ((useSessions.getState().whole[workspaceId] ?? false) !== is) useSessions.setState(({ whole }) => ({ whole: { ...whole, [workspaceId]: is } }));
}

/** A machine's whole answer: a session it had and does not name is gone. */
function land(source: Source, list: readonly Session[], since: Since) {
  flush();
  const named = new Set(list.map((row) => row.id));
  const whole = [...list, ...since.made.filter((row) => !named.has(row.id))].filter((row) => !since.gone.has(row.id));
  const alive = new Set(whole.map((row) => row.id));
  const kept = Object.entries(useUnsaid.getState()).filter(([, one]) => one.workspaceId === source.workspaceId);
  const lost = kept.flatMap(([id, { envId, made }]) => (made && envId === source.envId && !alive.has(id) ? [id] : []));
  const gone = new Set(source.ids.filter((id) => !alive.has(id) && !lost.includes(id)));
  const rows = { ...useSessions.getState().rows };
  for (const id of gone) delete rows[id];
  for (const row of whole) rows[row.id] = marked(row);
  source.ids = [...alive];
  source.listed = true;
  applied(rows, since.edits);
  commit(rows, [source.workspaceId]);
  if (gone.size > 0) for (const listener of goneListeners) listener(gone);
  if (lost.length > 0) for (const listener of lostListeners) listener(lost);

  const all = sourcesOf(source.workspaceId);
  if (all.length < envsOf(source.workspaceId).length || all.some((one) => !one.reader || !one.listed || one.since)) return;
  setWhole(source.workspaceId, true);
  if (!everyoneListed()) return;
  // One that is being made is on none yet.
  const ids = new Set([...all.flatMap((one) => one.ids), ...kept.map(([id]) => id)]);
  for (const listener of wholeListeners) listener(source.workspaceId, ids);
}

function made(envId: string, row: Session) {
  const source = sources.get(keyOf(row.workspaceId, envId));
  if (!source || source.ids.includes(row.id)) return;
  source.since?.made.push(row);
  // The first list is on its way, and brings it: alone it would show as if it were all there is.
  if (!useSessions.getState().lists[row.workspaceId]) return;
  flush();
  source.ids = [...source.ids, row.id];
  commit({ ...useSessions.getState().rows, [row.id]: marked(row) }, [row.workspaceId]);
}

function drop(ids: ReadonlySet<string>) {
  flush();
  const rows = { ...useSessions.getState().rows };
  for (const id of ids) delete rows[id];
  const touched = new Set<string>();
  for (const source of sources.values()) {
    for (const id of ids) source.since?.gone.add(id);
    if (!source.ids.some((id) => ids.has(id))) continue;
    source.ids = source.ids.filter((id) => !ids.has(id));
    touched.add(source.workspaceId);
  }
  commit(rows, touched);
  for (const listener of goneListeners) listener(ids);
}

/** Shows a session that is on no list yet: `envId`, the machine that has just made it; null while none has. */
export function putSession(row: Session, envId: string | null) {
  if (envId !== null) made(envId, row);
  useSessions.setState(({ rows }) => ({ rows: { ...rows, [row.id]: marked(row) } }));
}

/** Changes what is shown of a session that no machine has yet. */
export const changeSession = (id: string, change: Change) => useSessions.setState(({ rows }) => (rows[id] ? { rows: { ...rows, [id]: change(rows[id]) } } : {}));

/** They are no more, before their machine says so. */
export const dropSessions = (ids: readonly string[]) => drop(new Set(ids));
export const dropSession = (id: string) => dropSessions([id]);

/** Which of its sessions are listed may be others now. */
export function relist(workspaceIds: Iterable<string>) {
  const { rows, lists } = useSessions.getState();
  const known = [...workspaceIds].filter((id) => lists[id]);
  if (known.length > 0) commit(rows, known);
}

/** Two workspaces are one, or one goes by another id: what `from` showed is asked for again as `into`. */
function join(from: string, into: string) {
  const shown = Boolean(useSessions.getState().lists[from]);
  for (const [key, source] of sources) {
    if (source.workspaceId === from) {
      source.reader?.stop();
      sources.delete(key);
    } else if (source.workspaceId === into) source.reader?.load();
  }
  useSessions.setState(({ lists: { [from]: _, ...lists } }) => ({ lists }));
  if (shown) watchSessions(into);
}

const unread = (status: SessionStatus) => status === "done" || status === "error";

export function startSessions() {
  client.on("session-status", (payload, env) => {
    const { sessionId, status, updatedAt, providerSessionId } = payload as SessionStatusEvent;
    edit(env, sessionId, (row) => ({ ...row, status: status as SessionStatus, updatedAt, ...(providerSessionId && { providerSessionId }) }));
  });
  client.on("session-updated", (payload, env) => {
    const row = (payload as SessionUpdated).session as unknown as Session;
    // Its status comes in its own event, but for a finished turn that was read since.
    edit(env, row.id, (held) => ({ ...held, ...row, status: unread(held.status) ? row.status : held.status }));
  });
  client.on("session-turn", (payload, env) => {
    const { sessionId, turn } = payload as SessionTurnEvent;
    edit(env, sessionId, (row) => ({ ...row, turn }));
  });
  client.on("session-created", (payload, env) => made(env, (payload as SessionCreated).session as unknown as Session));
  client.on("sessions-deleted", (payload) => drop(new Set((payload as SessionsDeleted).ids)));
  client.on("workspaces-joined", (payload) => {
    const { from, into } = payload as CentralJoinPair;
    join(from, into);
  });
  useUnsaid.subscribe((now, before) => {
    const ids = [...new Set([...Object.keys(now), ...Object.keys(before)])];
    relist(new Set(ids.flatMap((id) => (now[id]?.listed === before[id]?.listed ? [] : (now[id] ?? before[id])!.workspaceId))));
  });
  // A machine that came back: what it said meanwhile was missed.
  onConnected((envId) => {
    for (const source of sources.values()) if (source.envId === envId) source.reader?.load();
  });
  subscribeLinks(() => {
    for (const id of new Set([...sources.values()].map((source) => source.workspaceId))) {
      const now = newIdOf(id);
      if (now) join(id, now);
      else watchSessions(id);
    }
  });
}
