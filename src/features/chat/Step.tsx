import { Icon, type IconName } from "../../kit/Icon";
import { Spinner } from "../../kit/Signal";
import { howShort, stepFailed, stepKind, stepOpens, stepText, type StepKind } from "../../lib/steps";
import { useBlock, useChat } from "../../state/transcripts";
import { StepBody } from "./StepBody";
import { useUnfolding } from "./unfolding";

const ICONS: Record<StepKind, IconName> = {
  command: "command",
  file: "file",
  edit: "edit",
  search: "search",
  web: "web",
  connector: "connectors",
  list: "tasks",
  thought: "thought",
  note: "message",
  tool: "tool",
};

/** Under this it was at once, which goes without saying. */
const WORTH_MS = 1000;

/** One thing the agent did: its picture, what it was, and how long it took when that is known. It opens onto what it ran and what came of it. */
export function Step({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const found = useChat(sessionId, (chat) => chat.found?.block === blockId);
  const [open, turn] = useUnfolding(sessionId, blockId, found);
  const block = useBlock(sessionId, blockId);
  const thought = useChat(sessionId, (chat) => chat.took.get(blockId));
  if (!block) return null;
  const took = block.tool?.durationMs ?? thought;
  const failed = stepFailed(block);
  const opens = stepOpens(block);
  const status = block.tool?.status;
  const line = (
    <>
      <span className={`grid w-[15px] flex-none place-items-center ${failed ? "text-bad" : "text-t3"}`}>
        {status === "pending" ? <Spinner /> : <Icon name={failed ? "alert" : ICONS[stepKind(block)]} size={15} />}
      </span>
      <span className="min-w-0 truncate">{stepText(block, status === "pending")}</span>
      {status === "interrupted" && <span className="flex-none text-t3">Stopped</span>}
      {opens && <Icon name="chevron-right" size={13} className="chat-chevron" />}
      {took !== undefined && took >= WORTH_MS && <span className="ml-auto flex-none pl-3 text-small text-t3 tabular-nums">{howShort(took)}</span>}
    </>
  );
  return (
    <li data-block={blockId} data-found={found || undefined}>
      {opens ? (
        <button type="button" aria-expanded={open} onClick={turn} className="chat-line chat-opens w-full">
          {line}
        </button>
      ) : (
        <div className="chat-line w-full">{line}</div>
      )}
      {open && opens && (
        <div className="chat-opened">
          <StepBody sessionId={sessionId} blockId={blockId} />
        </div>
      )}
    </li>
  );
}
