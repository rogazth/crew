import type { Session } from "../lib/types";

/** What a row's light says. Blue: it waits for you. Red: it stopped. `unread` is said by the name alone, darker. */
export type Light = "asks" | "stopped" | "working" | "unread";

const LOUDEST: readonly Light[] = ["asks", "stopped", "working", "unread"];

export function lightOf(session: Session): Light | null {
  if (session.status === "needs-input" || (session.pendingConfirms ?? 0) > 0 || session.asksBrowser) return "asks";
  if (session.status === "error") return "stopped";
  if (session.status === "working" || session.status === "starting") return "working";
  if (session.status === "done" || (session.cursor ?? 0) > (session.userSeen ?? 0)) return "unread";
  return null;
}

/** A subagent lives in the chat that started it, not in the sidebar. One handed to the person is theirs, like any they started. */
export const isSubagent = (session: Session): boolean => session.kind === "child" && Boolean(session.parentId) && !session.launchedBy;

export type Arranged = {
  bots: string[];
  sessions: string[];
  /** By row: the loudest of the chat and its subagents, which have no rows of their own. */
  lights: Record<string, Light>;
};

/** A workspace's sessions as the sidebar lists them: bots in the order they are kept, sessions with the last one to move first. */
export function arrange(rows: readonly Session[]): Arranged {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const lights: Record<string, Light> = {};
  const bots: string[] = [];
  const sessions: Session[] = [];

  for (const row of rows) {
    const shownIn = rowOf(row, byId);
    const light = lightOf(row);
    if (light && !(row !== shownIn && light === "unread")) {
      const held = lights[shownIn.id];
      if (!held || LOUDEST.indexOf(light) < LOUDEST.indexOf(held)) lights[shownIn.id] = light;
    }
    if (shownIn !== row) continue;
    if (row.kind === "bot") bots.push(row.id);
    else sessions.push(row);
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return { bots, sessions: sessions.map((row) => row.id), lights };
}

/** The row a session is shown in: its own, or for a subagent that of the chat at the head of its line, while there is one. */
function rowOf(session: Session, byId: ReadonlyMap<string, Session>): Session {
  const seen = new Set<string>();
  let row = session;
  while (isSubagent(row) && !seen.has(row.id)) {
    seen.add(row.id);
    const parent = byId.get(row.parentId!);
    if (!parent) break;
    row = parent;
  }
  return row;
}

/** `next`, or `held` when both say the same, so whoever reads it does not draw again. */
export function sameList(held: string[] | undefined, next: string[]): string[] {
  return held && held.length === next.length && held.every((id, at) => id === next[at]) ? held : next;
}

/** While the pointer is on the list its rows keep their places: what is new goes last, what is gone leaves. */
export function holdOrder(held: readonly string[], now: readonly string[]): string[] {
  const alive = new Set(now);
  const known = new Set(held);
  return [...held.filter((id) => alive.has(id)), ...now.filter((id) => !known.has(id))];
}

/** A long list's first `count` rows, and any after them that `keeps` says must show. */
export function trimList(ids: readonly string[], count: number, keeps: (id: string) => boolean): string[] {
  return ids.filter((id, at) => at < count || keeps(id));
}

/** `ids` with `id` right after `after`, or first when that is null. */
export function putAfter(ids: readonly string[], id: string, after: string | null): string[] {
  const rest = ids.filter((other) => other !== id);
  return rest.toSpliced(after === null ? 0 : rest.indexOf(after) + 1, 0, id);
}

/** The line under a bot's name: the last thing said in its chat, or what it is for while nothing was, or an older crewd does not say. */
export function lineOf({ lastMessage, description }: Session): string {
  if (!lastMessage) return description;
  return lastMessage.from === "user" ? `You: ${lastMessage.text}` : lastMessage.text;
}
