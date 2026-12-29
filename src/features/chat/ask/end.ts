import { changeEnd, changeView } from "../../../lib/asks";
import { answerSummary, mateOf, type Block } from "../../../lib/blocks";
import { permissionView } from "../../../lib/permission";
import { seen, seenInLine } from "../../../lib/seen";
import type { Reply } from "../../../state/asks";

/** How something that was asked ended. `ok`: it was allowed, answered or made. */
export type End = { what: string; said: string; ok: boolean; at: number | undefined };

const DECIDED = { allow: "Allowed", always: "Always allowed", deny: "Denied" };

/** Null while it waits. What was just answered here counts before the chat has it. */
export function endOf(block: Block, mine: { reply: Reply; at: number } | null): End | null {
  const { approval, question, confirm } = block;
  const reply = mine?.reply;
  const at = mine?.at ?? block.at;
  if (approval) {
    const decision = approval.decided ?? (reply && "decision" in reply ? reply.decision : undefined);
    const mate = mateOf(block);
    const { was } = permissionView(block);
    return decision ? { what: mate ? `${seenInLine(mate.name)}: ${was}` : was, said: DECIDED[decision], ok: decision !== "deny", at } : null;
  }
  if (question) {
    const answers = question.answers ?? (reply && "answers" in reply ? reply.answers : undefined);
    if (!answers && !question.dismissed && answers !== null) return null;
    const what = seen(question.questions[0]?.question ?? block.text);
    return answers ? { what, said: seen(answerSummary({ ...block, question: { ...question, answers } })), ok: true, at } : { what, said: "Not answered", ok: false, at };
  }
  if (!confirm) return null;
  const state = confirm.state !== "pending" ? confirm.state : reply && "apply" in reply ? (reply.apply ? "applied" : "declined") : "pending";
  return state === "pending" ? null : { what: changeView(confirm).title, said: changeEnd(state, confirm.action), ok: state === "applied", at };
}
