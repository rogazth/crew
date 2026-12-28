import { client } from "../lib/client";
import type { Session } from "../lib/types";
import { isInFront, onFront } from "./front";
import { forgetRead } from "./newLine";
import { changeSession, useSessions } from "./sessions";

/** Until where a chat was read, as one word: another one is worth telling. Null when all of it was. */
function news(row: Session | undefined): string | null {
  if (!row) return null;
  const ended = row.status === "done" || row.status === "error";
  return ended || (row.cursor ?? 0) > (row.userSeen ?? 0) ? `${row.cursor ?? 0} ${ended ? row.status : ""}` : null;
}

/** Whether something in it was not read yet. */
export const isUnread = (row: Session | undefined): boolean => news(row) !== null;

/** Marks a chat as read while it is in front of the person, and each time something is new in it. Answers what stops it. */
export function readWhileShown(sessionId: string): () => void {
  let told: string | null = null;
  const read = () => {
    const row = useSessions.getState().rows[sessionId];
    const now = news(row);
    if (!row || now === null) return void (told = null);
    if (now === told || !isInFront()) return;
    told = now;
    const again = () => {
      if (told === now) told = null;
    };
    if ((row.cursor ?? 0) > (row.userSeen ?? 0)) client.request("session_mark_seen", { id: sessionId, cursor: row.cursor }).catch(again);
    if (row.status === "done" || row.status === "error") client.request("session_mark_read", { id: sessionId }).catch(again);
  };
  read();
  const stop = useSessions.subscribe((state, before) => {
    if (state.rows[sessionId] !== before.rows[sessionId]) read();
  });
  const leave = onFront(read);
  return () => {
    stop();
    leave();
  };
}

/** Marks chats as read without opening them. They are so here at once. */
export function markRead(sessionIds: readonly string[]) {
  const { rows } = useSessions.getState();
  forgetRead(sessionIds);
  for (const id of sessionIds) {
    const row = rows[id];
    if (!row) continue;
    if ((row.cursor ?? 0) > (row.userSeen ?? 0)) client.request("session_mark_seen", { id, cursor: row.cursor }).catch(() => {});
    if (row.status === "done" || row.status === "error") client.request("session_mark_read", { id }).catch(() => {});
    changeSession(id, (held) => ({ ...held, userSeen: held.cursor ?? 0, ...((held.status === "done" || held.status === "error") && { status: "idle" as const }) }));
  }
}
