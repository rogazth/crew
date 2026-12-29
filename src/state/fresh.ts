import { isRetired } from "../lib/models";
import { isUntouched, saysNothing } from "../lib/newSession";
import type { Session } from "../lib/types";
import { useAccess } from "./browserAccess";
import { draftOf, useDrafts } from "./drafts";
import { useSessions } from "./sessions";
import { chatOf, useChat, type Chat } from "./transcripts";
import { unsaidNow, useUnsaid } from "./unsaid";

const isEmpty = (chat: Chat) => chat.rows.length === 0 && !chat.working && !chat.more;
const isRead = (chat: Chat) => chat.status === "ready";

/** Whether it is sure that nothing was said in a session: in doubt, something was. */
export function isNew(row: Session): boolean {
  const chat = chatOf(row.id);
  return unsaidNow(row.id) !== undefined || (saysNothing(row) && (isUntouched(row) || (isRead(chat) && isEmpty(chat))));
}

/** Whether nothing was said yet in a session of the person's: it can still work anywhere. Known before its transcript is read of one that was never touched, and in any other once it is. */
export function useFresh(sessionId: string): boolean {
  const mine = useUnsaid((state) => sessionId in state);
  const quiet = useSessions((state) => {
    const row = state.rows[sessionId];
    return row !== undefined && saysNothing(row) && !isRetired(row.provider) && (isUntouched(row) ? "sure" : "maybe");
  });
  const read = useChat(sessionId, isRead);
  const empty = useChat(sessionId, isEmpty);
  // What is said first shows before the chat holds it.
  const saying = useDrafts((state) => draftOf(state, sessionId).out.length > 0);
  const asked = useAccess((state) => state.asks.some(({ chats }) => chats.includes(sessionId)));
  return (mine || quiet === "sure" || (quiet === "maybe" && read)) && empty && !saying && !asked;
}

/** Whether a chat has anything to look for. Until it is read, by what its machine lists of it. */
export function useHasWords(sessionId: string): boolean {
  const listed = useSessions((state) => Boolean(state.rows[sessionId]?.lastMessage));
  const read = useChat(sessionId, isRead);
  const empty = useChat(sessionId, isEmpty);
  return read ? !empty : listed;
}
