import { plainMentions } from "../lib/crewRefs";
import { plainLine } from "../lib/plainText";
import type { Session } from "../lib/types";

/** What a row's light says. Blue: it waits for you. Red: it stopped. `unread` is said by the name alone, darker. */
export type Light = "asks" | "stopped" | "working" | "unread";

const LOUDEST: readonly Light[] = ["asks", "stopped", "working", "unread"];

/** Whether it waits for an answer, whoever is to give it. */
export const waits = (session: Session): boolean => session.status === "needs-input" || (session.pendingConfirms ?? 0) > 0 || Boolean(session.asksBrowser);

/**
 * Whether what a subagent asks in words is the person's to answer. It asks whoever started it, who answers: what is left is only what that one
 * may not decide. The person is asked for it in the chat at the head of its line.
 */
export const passesOn = (session: Session): boolean => (session.pendingConfirms ?? 0) > 0 || (session.status === "needs-input" && session.lastEvent?.asksOf === "user");

/** `own`: it is the chat the person talks to, and not one that works for another. */
export function lightOf(session: Session, own = !isSubagent(session)): Light | null {
  if (waits(session)) return own || session.asksBrowser || passesOn(session) ? "asks" : "working";
  if (session.status === "error") return "stopped";
  if (session.status === "working" || session.status === "starting") return "working";
  if (session.status === "done" || (session.cursor ?? 0) > (session.userSeen ?? 0)) return "unread";
  return null;
}

/** The first to see to of several. */
export const loudest = (lights: readonly (Light | undefined)[]): Light | undefined => LOUDEST.find((light) => lights.includes(light));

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
    const shownIn = headOf(row, (id) => byId.get(id));
    const light = lightOf(row, shownIn === row);
    // What a subagent finished, and that it failed, is for whoever started it.
    if (light && (row === shownIn || light === "asks" || light === "working")) {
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

/** The chat a session answers in: its own, or for a subagent the one at the head of its line, while there is one. */
export function headOf(session: Session, find: (id: string) => Session | undefined): Session {
  const seen = new Set<string>();
  let row = session;
  while (isSubagent(row) && !seen.has(row.id)) {
    seen.add(row.id);
    const parent = find(row.parentId!);
    if (!parent) break;
    row = parent;
  }
  return row;
}

/** Whoever asks the person something in a chat: the chat itself first, and then the subagents under it, from the one that waits the longest. */
export function askersOf(rows: Readonly<Record<string, Session>>, chat: string): string[] {
  return Object.values(rows)
    .filter((row) => waits(row) && headOf(row, (id) => rows[id]).id === chat && lightOf(row, row.id === chat) === "asks")
    .sort((a, b) => Number(b.id === chat) - Number(a.id === chat) || a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
    .map(({ id }) => id);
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

/** The line under a bot's name: the last thing said in its chat. None while nothing was, or an older crewd does not say: what it is for is for the agents. */
export function lineOf({ lastMessage }: Session): string {
  if (!lastMessage) return "";
  if (lastMessage.from !== "user") return lastMessage.text;
  // An agent's words arrive plain. The user's arrive as typed, on one line: a fence in it is a word like any other.
  const typed = lastMessage.text.replace(/(```|~~~)\w*/g, "").replace(/\s+/g, " ").trim();
  return `You: ${plainLine(plainMentions(typed))}`;
}
