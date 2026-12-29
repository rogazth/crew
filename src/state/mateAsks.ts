import { create } from "zustand";
import type { Block } from "../lib/blocks";
import { reply, replyKey, type Reply } from "./asks";
import { chatOf } from "./transcripts";

/** What the person answered in a chat for one of its subagents. `after`: the row that was the chat's last then, under which it stays. */
export type MateAnswer = { key: string; from: string; name: string; block: Block; after: string | undefined };

/** Since the window opened, by chat. */
export const useMateAnswers = create<Record<string, readonly MateAnswer[]>>()(() => ({}));

/** Answers in `chat` what its subagent `from` could not get from whoever started it. */
export function answerMate(chat: string, from: string, name: string, block: Block, said: Reply) {
  const key = replyKey(from, block.id);
  const answer = { key, from, name, block, after: chatOf(chat).rows.at(-1) };
  // One that did not get there is answered again.
  useMateAnswers.setState((state) => ({ [chat]: [...(state[chat] ?? []).filter((one) => one.key !== key), answer] }));
  void reply(from, block, said);
}
