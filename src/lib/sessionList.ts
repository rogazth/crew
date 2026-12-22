import type { Session } from "./types";

/**
 * A row the daemon says changed, over the one on screen: the bot's own
 * rewrite of its description, a terminal that moved to a new conversation.
 * Its status stays the window's to report, but for the unread the daemon
 * handed to the conversation it left, and a finished or failed turn the
 * daemon has since marked read.
 */
export function applyUpdated(held: Session, row: Session): Session {
  return {
    ...held,
    name: row.name,
    provider: row.provider,
    model: row.model,
    effort: row.effort,
    serviceTier: row.serviceTier ?? "",
    autonomy: row.autonomy,
    description: row.description,
    providerSessionId: row.providerSessionId,
    status: held.status === "done" || held.status === "error" ? row.status : held.status,
    // Where it got and what the user read of it: a child's chip, a handoff's unread dot.
    ...(row.cursor !== undefined ? { cursor: row.cursor } : {}),
    ...(row.userSeen !== undefined ? { userSeen: row.userSeen } : {}),
    ...(row.lastEvent ? { lastEvent: row.lastEvent } : {}),
    ...(row.parentName !== undefined ? { parentName: row.parentName } : {}),
    ...(row.launchedByName !== undefined ? { launchedByName: row.launchedByName } : {}),
    ...(row.paused !== undefined ? { paused: row.paused } : {}),
    ...(row.limitUntil !== undefined ? { limitUntil: row.limitUntil } : {}),
    ...(row.wakesAt !== undefined ? { wakesAt: row.wakesAt } : {}),
    ...(row.pendingConfirms !== undefined ? { pendingConfirms: row.pendingConfirms } : {}),
  };
}

/**
 * One machine's answer into a workspace's list, which holds every machine's.
 * `gone` are the ones it had and no longer names; `rankOf` puts the machines
 * in order, each with its sessions as it listed them.
 */
export function withListed(held: Session[], list: Session[], gone: ReadonlySet<string>, rankOf: (id: string) => number): Session[] {
  const listed = new Set(list.map((session) => session.id));
  const rest = held.filter((session) => !listed.has(session.id) && !gone.has(session.id));
  return [...list, ...rest].sort((a, b) => rankOf(a.id) - rankOf(b.id));
}

/** `list` in the order of `ids`; the ones it doesn't name stay as they come, after them. */
export function inOrder(list: Session[], ids: readonly string[] | undefined): Session[] {
  if (!ids || ids.length === 0) return list;
  const at = new Map(ids.map((id, index) => [id, index]));
  return [...list].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
}

export type SessionChange = (session: Session) => Session;
export type SessionEdit = readonly [id: string, change: SessionChange];

/**
 * Edits by session id, applied in order over every workspace's list in one
 * pass. A list nothing touched keeps its identity, and so does the registry
 * when no edit changed a row.
 */
export function editRegistry(registry: Record<string, Session[]>, edits: readonly SessionEdit[]): Record<string, Session[]> {
  const byId = new Map<string, SessionChange[]>();
  for (const [id, change] of edits) {
    const chain = byId.get(id);
    if (chain) chain.push(change);
    else byId.set(id, [change]);
  }
  let next = registry;
  for (const [workspace, list] of Object.entries(registry)) {
    let edited: Session[] | null = null;
    list.forEach((session, at) => {
      const chain = byId.get(session.id);
      if (!chain) return;
      const row = chain.reduce((held, change) => change(held), session);
      if (row === session) return;
      edited ??= list.slice();
      edited[at] = row;
    });
    if (edited) next = { ...next, [workspace]: edited };
  }
  return next;
}

/** How long a burst of edits from the daemon waits to land as one render. */
export const EDIT_WINDOW_MS = 100;

/**
 * Edits the daemon's events cause, handed to `apply` at most once per
 * `windowMs`: the first goes at once, the ones that follow close behind it
 * wait for the window to end and go together. A user's own edit passes
 * `now`, which takes whatever waits along with it so the order holds.
 */
export function editQueue(apply: (edits: SessionEdit[]) => void, windowMs = EDIT_WINDOW_MS) {
  let waiting: SessionEdit[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = -Infinity;

  function flush() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (waiting.length === 0) return;
    const batch = waiting;
    waiting = [];
    last = Date.now();
    apply(batch);
  }

  return {
    push(id: string, change: SessionChange, now = false) {
      waiting.push([id, change]);
      if (now) return flush();
      if (timer !== null) return;
      const left = last + windowMs - Date.now();
      if (left <= 0) flush();
      else timer = setTimeout(flush, left);
    },
    flush,
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      waiting = [];
    },
  };
}
