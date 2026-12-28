import { create } from "zustand";
import type { Said } from "../lib/asks";
import type { Answers, Block } from "../lib/blocks";
import { client } from "../lib/client";
import { centralOf, linkOf, LOCAL, machineOfSession } from "../lib/client/registry";
import { isOff } from "../lib/envText";
import { failureText } from "../lib/failure";
import type { ApprovalDecision, BlockConfirm } from "../lib/protocol";
import { awayOf, awayText } from "./away";

/** What the person answers: a permission, a question (null: none of it), or a change (whether it is made). */
export type Reply = { decision: ApprovalDecision } | { answers: Answers | null } | { apply: boolean };

/** An answer given in this window. The chat shows it at once, before its machine has it. */
export type Replied = { reply: Reply; at: number } | { problem: string };

/** By chat and block. */
export const useReplies = create<Record<string, Replied>>()(() => ({}));
export const replyKey = (sessionId: string, blockId: string) => `${sessionId}\0${blockId}`;

/** An agent's change is asked of its chat's machine; one to what machines share, of the machine that keeps it. */
async function answerChange(sessionId: string, confirm: BlockConfirm, apply: boolean) {
  const env = machineOfSession(sessionId) ?? LOCAL;
  const keeper = centralOf(env);
  if (keeper && keeper !== env && confirm.kind.startsWith("workspace")) {
    const link = linkOf(keeper);
    if (!link || !isOff(link)) return client.request("central_proposal_decide", { id: confirm.id, approve: apply }, keeper);
    // To leave it as it is needs nobody.
    if (apply) throw new Error(awayOf(keeper) === "off" ? `${link.name} is off, and it keeps what your machines share` : awayText(keeper));
  }
  return client.request("confirm_answer", { sessionId, confirmId: confirm.id, apply });
}

function tell(sessionId: string, { approval, question, confirm }: Block, reply: Reply): Promise<unknown> {
  if ("decision" in reply) return client.request("turn_respond", { sessionId, requestId: approval!.requestId, decision: reply.decision });
  if ("answers" in reply) return client.request("turn_answer", { sessionId, requestId: question!.requestId, answers: reply.answers });
  return answerChange(sessionId, confirm!, reply.apply);
}

/** Answers what an agent asked. One that does not get there is asked again, and says why. */
export async function reply(sessionId: string, block: Block, reply: Reply) {
  const key = replyKey(sessionId, block.id);
  const held = useReplies.getState()[key];
  if (held && "reply" in held) return;
  useReplies.setState({ [key]: { reply, at: Date.now() } });
  try {
    await tell(sessionId, block, reply);
  } catch (failure) {
    useReplies.setState({ [key]: { problem: failureText(failure) } });
  }
}

/** What was answered so far of an agent's questions, in their order, and which one is on screen. It stays when the chat is left. */
export type Answering = { step: number; said: readonly (Said | undefined)[] };
const BEGIN: Answering = { step: 0, said: [] };

const useAnswering = create<Record<string, Answering>>()(() => ({}));
export const useAnswers = (key: string): Answering => useAnswering((state) => state[key] ?? BEGIN);
export const changeAnswers = (key: string, change: (held: Answering) => Partial<Answering>) =>
  useAnswering.setState((state) => {
    const held = state[key] ?? BEGIN;
    return { [key]: { ...held, ...change(held) } };
  });
