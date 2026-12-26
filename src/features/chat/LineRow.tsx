import type { IconName } from "../../kit/Icon";
import { Markdown } from "../../kit/Markdown";
import type { Block } from "../../lib/blocks";
import { happened } from "../../lib/steps";
import { useBlock, useChat } from "../../state/transcripts";
import { QuietLine } from "./QuietLine";

function iconOf(block: Block): IconName {
  const detail = block.tool?.detail;
  if (block.fromBot || (detail?.kind === "message" && !detail.what)) return "message";
  return detail ? "bot" : "message";
}

/** One line of what happened: a letter, an agent that was started, a note of Crew's. */
export function LineRow({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const block = useBlock(sessionId, blockId);
  const found = useChat(sessionId, (chat) => chat.found?.block === blockId);
  if (!block) return null;
  const { what, text, whole, state } = happened(block);
  // A note of one line is all there is of it, and wraps when it is long.
  if (!what && whole === text) return <p className={`talk-note ${state === "failed" ? "text-bad" : ""}`}>{text}</p>;
  return (
    <QuietLine sessionId={sessionId} line={blockId} icon={iconOf(block)} what={what} text={text} running={state === "running"} failed={state === "failed"} shown={found}>
      {whole && <Markdown text={whole} className="talk-thought" />}
    </QuietLine>
  );
}
