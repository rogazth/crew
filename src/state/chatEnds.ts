import { create } from "zustand";
import { awaitsUser, type Block } from "../lib/blocks";
import { client } from "../lib/client";
import { failureText } from "../lib/failure";
import { answerOf, failureOf, lineSaid } from "../lib/lastSaid";
import type { MessagePage } from "../lib/protocol";
import type { Session } from "../lib/types";
import { replyKey, useReplies } from "./asks";
import { useSessions } from "./sessions";

/** The end of chats that are told of where they are not open: what they ask, and why they stopped. Read once for each time they are another. */
type End = { of: string; blocks: readonly Block[] };
const useEnds = create<Record<string, End>>()(() => ({}));

const TAIL = 20;
/** What a chat asks is written just after it says that it waits. */
const WRITTEN_MS = 300;

const stateOf = ({ status, updatedAt, pendingConfirms }: Session) => `${status} ${updatedAt} ${pendingConfirms ?? 0}`;
const waits = (block: Block) => awaitsUser(block) || block.confirm?.state === "pending";
const reading = new Map<string, string>();

async function read(row: Session) {
  const of = stateOf(row);
  if (reading.get(row.id) === of || useEnds.getState()[row.id]?.of === of) return;
  reading.set(row.id, of);
  const tail = () => client.request<MessagePage>("transcript_tail", { sessionId: row.id, limit: TAIL, steps: false }).then(({ blocks, waiting = [] }) => [...blocks, ...waiting.filter(({ id }) => !blocks.some((block) => block.id === id))]);
  try {
    let blocks = await tail();
    if (row.status === "needs-input" && !blocks.some(waits)) {
      await new Promise((later) => setTimeout(later, WRITTEN_MS));
      blocks = await tail();
    }
    if (reading.get(row.id) === of) useEnds.setState({ [row.id]: { of, blocks } });
  } catch {
    // Its machine is off: it is read when there is something new of it.
  } finally {
    if (reading.get(row.id) === of) reading.delete(row.id);
  }
}

/** Keeps the end of a chat current while it is told of. The answer ends it. */
export function watchEnd(sessionId: string): () => void {
  const look = () => {
    const row = useSessions.getState().rows[sessionId];
    // At work it has nothing to tell, and changes all the time.
    if (row && ((row.status !== "working" && row.status !== "starting") || row.pendingConfirms)) void read(row);
  };
  look();
  return useSessions.subscribe(({ rows }, before) => rows[sessionId] !== before.rows[sessionId] && look());
}

/** What a chat waits for that was not answered here, the first of it. Undefined until its end is read. */
export function useWaitsFor(sessionId: string): Block | null | undefined {
  const blocks = useEnds((state) => state[sessionId]?.blocks);
  const replies = useReplies();
  if (!blocks) return undefined;
  return blocks.find((block) => {
    const mine = replies[replyKey(sessionId, block.id)];
    return waits(block) && !(mine && "reply" in mine);
  }) ?? null;
}

/** What happened in a chat that ended, in a line. Undefined until it is known. An older crewd does not say it with the chat: then its end does. */
export function useHowItEnded(sessionId: string): string | undefined {
  const failed = useSessions((state) => state.rows[sessionId]?.status === "error");
  const said = useSessions((state) => (state.rows[sessionId]?.lastMessage?.from === "agent" ? state.rows[sessionId].lastMessage.text : null));
  const blocks = useEnds((state) => state[sessionId]?.blocks);
  if (!failed && said) return lineSaid(said) || "Finished";
  if (!blocks) return undefined;
  if (!failed) return answerOf(blocks) || "Finished";
  const why = failureOf(blocks);
  return why ? failureText(why) : "Ended with an error";
}

/** Whether that line has to be read from its end. */
export const needsEnd = ({ status, lastMessage }: Session): boolean => status === "error" || lastMessage?.from !== "agent";
