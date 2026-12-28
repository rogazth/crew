import { FileIcon } from "../../kit/FileIcon";
import { Icon } from "../../kit/Icon";
import { stepOpens } from "../../lib/steps";
import { shortTime } from "../../lib/time";
import type { Item } from "../../lib/work";
import { useChat } from "../../state/transcripts";
import { StepBody } from "./StepBody";
import { useUnfolding } from "./unfolding";

/** Under this it was at once, which goes without saying. */
const WORTH_MS = 1000;

/** One thing the agent did, among others like it: what it was, and what changed or how long it took. It opens onto what it ran and what came of it. */
export function Step({ sessionId, item }: { sessionId: string; item: Item }) {
  const { id, steps, text, file, lines, stopped, failed } = item;
  const found = useChat(sessionId, (chat) => chat.found !== null && steps.includes(chat.found.block));
  const [open, turn] = useUnfolding(sessionId, id, found);
  const ms = useChat(sessionId, (chat) => item.ms || (chat.took.get(id) ?? 0));
  const opens = useChat(sessionId, ({ blocks }) => steps.some((step) => blocks.has(step) && stepOpens(blocks.get(step)!)));
  const end = lines ? `+${lines.added} \u2212${lines.removed}` : ms >= WORTH_MS ? shortTime(ms) : "";
  const line = (
    <>
      {file && <FileIcon name={file} size={15} />}
      <span className="min-w-0 truncate">{text}</span>
      {(stopped || failed) && <span className="flex-none text-t3">{stopped ? "Stopped" : "Failed"}</span>}
      {opens && <Icon name="chevron-right" size={13} className="chat-chevron" />}
      {end && <span className="ml-auto flex-none pl-3 text-t3 tabular-nums">{end}</span>}
    </>
  );
  return (
    <li data-block={id} data-found={found || undefined}>
      {opens ? (
        <button type="button" aria-expanded={open} onClick={turn} className="chat-line chat-opens w-full">
          {line}
        </button>
      ) : (
        <div className="chat-line w-full">{line}</div>
      )}
      {open && opens && (
        <div className="chat-opened">
          {steps.map((step) => (
            <StepBody key={step} sessionId={sessionId} blockId={step} />
          ))}
        </div>
      )}
    </li>
  );
}
