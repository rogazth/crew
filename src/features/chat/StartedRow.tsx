import { agentState } from "../../lib/steps";
import { useChat, wasFoundIn } from "../../state/transcripts";
import { LineRow } from "./LineRow";
import { QuietLine } from "./QuietLine";

/** Agents that were started one after the other, in one line that opens onto what each was told. */
export function StartedRow({ sessionId, lines }: { sessionId: string; lines: readonly string[] }) {
  const running = useChat(sessionId, ({ blocks }) =>
    lines.some((id) => {
      const block = blocks.get(id);
      return block?.tool?.detail?.kind === "agent" ? agentState(block) === "running" : block?.tool?.status === "pending";
    }),
  );
  return (
    <QuietLine sessionId={sessionId} line={`row ${lines[0]}`} icon="bot" text={`Started ${lines.length} agents`} running={running} shown={wasFoundIn(sessionId, lines[0]!)}>
      <div className="grid gap-2">
        {lines.map((id) => (
          <Started key={id} sessionId={sessionId} blockId={id} />
        ))}
      </div>
    </QuietLine>
  );
}

function Started({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const found = useChat(sessionId, (chat) => chat.found?.block === blockId);
  return (
    <div data-block={blockId} data-found={found || undefined}>
      <LineRow sessionId={sessionId} blockId={blockId} />
    </div>
  );
}
