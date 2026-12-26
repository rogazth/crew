import { isRetired } from "../lib/models";
import { saysNothing } from "../lib/newSession";
import { useAccess } from "./browserAccess";
import { draftOf, useDrafts } from "./drafts";
import { useSessions } from "./sessions";
import { useChat } from "./transcripts";
import { useUnsaid } from "./unsaid";

/** Whether nothing was said yet in a session of the person's: it can still work anywhere. Known before its transcript is read. */
export function useFresh(sessionId: string): boolean {
  const mine = useUnsaid((state) => sessionId in state);
  const quiet = useSessions((state) => {
    const row = state.rows[sessionId];
    return row !== undefined && saysNothing(row) && !isRetired(row.provider);
  });
  const empty = useChat(sessionId, (chat) => chat.rows.length === 0 && !chat.working && !chat.more);
  // What is said first shows before the chat holds it.
  const saying = useDrafts((state) => draftOf(state, sessionId).out.length > 0);
  const asked = useAccess((state) => state.asks.some(({ chats }) => chats.includes(sessionId)));
  return (mine || quiet) && empty && !saying && !asked;
}
