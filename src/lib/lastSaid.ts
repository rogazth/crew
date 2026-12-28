import { awaitsUser, type Block } from "./blocks";
import { bubblesOf } from "./bubbles";
import { plainMentions } from "./crewRefs";
import { isNoReply } from "./noReply";
import { plainLine } from "./plainText";
import { callTitle } from "./steps";

/** The first line of what an agent wrote, in plain words. */
export const lineSaid = (text: string): string => plainLine(plainMentions(bubblesOf(text)[0] ?? ""));

/** The start of a turn's answer, from the end of its transcript: empty when it said nothing, null when it ended quiet, or with a message that was told as it was sent. */
export function answerOf(blocks: readonly Block[]): string | null {
  for (const block of blocks.toReversed()) {
    if (block.role === "user") break;
    if (block.role !== "assistant") continue;
    if (block.sent || block.hidden || isNoReply(block.text)) return null;
    const line = lineSaid(block.text);
    if (line) return line;
  }
  return "";
}

/** The last thing the person or a bot said, in a line, from the end of its transcript. Null when none of it is one. `live`: its last turn still goes, so its last words may be a note. */
export function saidLast(blocks: readonly Block[], live: boolean): string | null {
  let answered = live;
  for (const { role, text, sent, hidden, fromBot } of blocks.toReversed()) {
    if (role === "user") {
      answered = false;
      const line = hidden || fromBot ? "" : plainLine(plainMentions(text));
      if (line) return `You: ${line}`;
    }
    if (role !== "assistant" || (!sent && answered)) continue;
    if (!sent) answered = true;
    const line = hidden || isNoReply(text) ? "" : lineSaid(text);
    if (line) return line;
  }
  return null;
}

/** Why a turn failed, as its transcript ends. */
export const failureOf = (blocks: readonly Block[]): string => plainLine(blocks.findLast((block) => block.role === "system" && block.kind === "error")?.text ?? "");

/** What a chat waits for, the last thing it asked. */
export function askOf(blocks: readonly Block[]): { kind: "approval" | "needs-input"; text: string } | null {
  const asked = blocks.findLast(awaitsUser);
  if (asked?.approval) return { kind: "approval", text: `Asks for permission: ${callTitle(asked.text, asked.approval.name)}` };
  const question = asked?.question?.questions[0]?.question;
  return question ? { kind: "needs-input", text: `Asks: ${plainLine(question)}` } : null;
}
