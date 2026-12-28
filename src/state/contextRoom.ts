import { COMPACT, isCompact } from "../lib/context";
import { hasLanded, say } from "./composer";
import { draftOf, useDrafts } from "./drafts";
import { useChat, type Chat } from "./transcripts";

/** Asks the provider to compact now, as the command written in the field would. What is in the field stays. */
export const compactNow = (sessionId: string) => say(sessionId, COMPACT);

function isOnIt({ working, rows, row, blocks }: Chat): boolean {
  const said = working && rows.findLast((id) => row.get(id)?.by === "me");
  return Boolean(said && isCompact(blocks.get(said)?.text ?? ""));
}

/** Whether it is compacting because someone asked: from the press until the turn it makes ends, whoever wrote it and wherever. */
export function useCompacting(sessionId: string): boolean {
  const sent = useDrafts((state) => draftOf(state, sessionId).out.find(({ text, problem }) => !problem && isCompact(text)));
  return useChat(sessionId, (chat) => isOnIt(chat) || (sent !== undefined && !hasLanded(chat, sent)));
}
