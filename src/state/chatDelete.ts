import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import type { Session } from "../lib/types";
import { isSubagent } from "./arrange";
import { forgo } from "./newSessions";
import { dropSessions, putSession, useSessions } from "./sessions";
import { unsaidNow } from "./unsaid";

type Rows = Readonly<Record<string, Session>>;

/** Whether a chat can be deleted from its row: a bot is in its profile, and one that was not made yet is only closed. */
export const hasChatMenu = (id: string) => {
  const row = useSessions.getState().rows[id];
  return row !== undefined && row.kind !== "bot" && unsaidNow(id)?.made !== false;
};

/** The subagents of a chat, and theirs. A session it started for the person is not one of them, and stays. */
export function subagentsOf(rows: Rows, chat: string): string[] {
  const all = Object.values(rows).filter(isSubagent);
  const found = new Set([chat]);
  // What is added while it goes is gone through too.
  for (const id of found) for (const row of all) if (row.parentId === id) found.add(row.id);
  found.delete(chat);
  return [...found];
}

const AT_WORK = new Set(["working", "starting", "needs-input"]);

/** What to know before a chat is deleted, in a line. */
export function goesWith(rows: Rows, chat: string): string | undefined {
  const working = AT_WORK.has(rows[chat]?.status ?? "");
  const many = subagentsOf(rows, chat).length;
  const team = many === 1 ? "its subagent goes too" : `its ${many} subagents go too`;
  if (many === 0) return working ? "It is still working." : undefined;
  return working ? `It is still working, and ${team}.` : `${team[0]!.toUpperCase()}${team.slice(1)}.`;
}

const alone = ({ parentId: _, ...row }: Session): Session => row;

/** Deletes a chat and its subagents, which have no place without it. */
export async function deleteChat(id: string) {
  if (unsaidNow(id)) return forgo(id);
  const { rows } = useSessions.getState();
  const env = envOfSession(id);
  const team = subagentsOf(rows, id);
  // The chat first: it would go back to work as each of the others ends.
  await client.request("session_delete", { id }, env);
  dropSessions([id, ...team]);
  for (const one of team) {
    // One that could not be deleted is on the list from now on, where it can be again.
    await client.request("session_delete", { id: one }, env).catch(() => putSession(alone(rows[one]!), env));
  }
}
