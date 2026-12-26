import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import { CAP_KEY, capOf, COMPACT, isCompact } from "../lib/context";
import { hasLanded, say } from "./composer";
import { commandsOf } from "./composerCommands";
import { draftOf, useDrafts } from "./drafts";
import { useSessions } from "./sessions";
import { useChat, type Chat } from "./transcripts";

/** The most a bot's conversation holds, by machine, once it was read. */
const useCaps = create<Record<string, number>>()(() => ({}));
export const useCap = (sessionId: string): number | undefined => useCaps((state) => state[envOfSession(sessionId)]);

async function readCap(sessionId: string) {
  const env = envOfSession(sessionId);
  const raw = await client.request<string | null>("settings_get", { key: CAP_KEY }, env).catch(() => undefined);
  if (raw !== undefined) useCaps.setState({ [env]: capOf(raw) });
}

/** Brings what a chat's card says besides its reading, so that it opens with all of it. */
export const readRoom = (sessionId: string) => void (useSessions.getState().rows[sessionId]?.kind === "bot" ? readCap(sessionId) : commandsOf(sessionId));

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
