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

/**
 * One line of what happened: a letter, an agent that was started, a note of Crew's. Whom it is about is a line of what it opens,
 * or its own name in a list of them (`byName`).
 */
export function LineRow({ sessionId, blockId, byName = false }: { sessionId: string; blockId: string; byName?: boolean }) {
  const block = useBlock(sessionId, blockId);
  const found = useChat(sessionId, (chat) => chat.found?.block === blockId);
  if (!block) return null;
  const { what, who, text, whole, state } = happened(block);
  // A note of one line is all there is of it, and wraps when it is long.
  if (!what && whole === text) return <p className={`talk-note ${state === "failed" ? "text-bad" : ""}`}>{text}</p>;
  const names = byName ? [] : who;
  return (
    <QuietLine sessionId={sessionId} line={blockId} icon={iconOf(block)} what={(byName && who.join(", ")) || what} text={text} running={state === "running"} failed={state === "failed"} shown={found}>
      {(names.length > 0 || whole) && (
        <>
          {names.map((name, at) => (
            <p key={at} title={name} className="truncate text-body text-t1">
              {name}
            </p>
          ))}
          {whole && <Markdown text={whole} className="talk-thought" />}
        </>
      )}
    </QuietLine>
  );
}
