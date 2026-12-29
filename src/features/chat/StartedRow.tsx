import { Mark } from "../../kit/Mark";
import { Markdown } from "../../kit/Markdown";
import { happened } from "../../lib/steps";
import { useSessions } from "../../state/sessions";
import { useBlock, useChat, wasFoundIn } from "../../state/transcripts";
import { LineRow } from "./LineRow";
import { openMate, useMate } from "./mate";
import { QuietLine } from "./QuietLine";

/** Agents that were started one after the other, in one line that opens onto what came of each. Who is at work is told under the writer. */
export function StartedRow({ sessionId, lines }: { sessionId: string; lines: readonly string[] }) {
  return (
    <QuietLine sessionId={sessionId} line={`row ${lines[0]}`} icon="bot" text={`Started ${lines.length} agents`} shown={wasFoundIn(sessionId, lines[0]!)}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {lines.map((id) => (
          <Started key={id} sessionId={sessionId} blockId={id} />
        ))}
      </div>
    </QuietLine>
  );
}

function Started({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const block = useBlock(sessionId, blockId);
  const found = useChat(sessionId, (chat) => chat.found?.block === blockId);
  const detail = block?.tool?.detail;
  const mate = detail?.kind === "message" && !detail.error ? detail.toId : undefined;
  const isHere = useSessions((state) => mate !== undefined && mate in state.rows);
  // One of the provider's own has no chat: its line holds what it was told and what it said.
  const own = detail?.kind === "agent" && block ? happened(block) : null;
  return (
    <div data-block={blockId} data-found={found || undefined}>
      {isHere ? (
        <Came id={mate!} />
      ) : own ? (
        <QuietLine sessionId={sessionId} line={blockId} icon="bot" what={own.who[0] ?? "Agent"} text={own.text || (own.state === "running" ? "Working" : "")} failed={own.state === "failed"} shown={found}>
          {own.whole && <Markdown text={own.whole} className="talk-thought" />}
        </QuietLine>
      ) : (
        <LineRow sessionId={sessionId} blockId={blockId} byName />
      )}
    </div>
  );
}

/** Who it is, and what came of it. It opens as the chat it is. */
function Came({ id }: { id: string }) {
  const { name, provider, at, on } = useMate(id);
  return (
    <button type="button" className="chat-line chat-opens w-full" onClick={() => openMate(id)}>
      <span className="grid w-[15px] flex-none place-items-center">
        <Mark provider={provider} />
      </span>
      <span title={name} className="w-[34%] max-w-44 flex-none truncate">
        {name}
      </span>
      <span className={`min-w-0 flex-1 truncate ${CAME[at ?? "done"]}`}>{on}</span>
    </button>
  );
}
const CAME = { stopped: "text-bad", working: "text-t3", waiting: "text-t3", done: "text-t3" };
