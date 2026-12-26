import { Icon } from "../../kit/Icon";
import { Spinner } from "../../kit/Signal";
import { stepFailed, stepOpens, workText } from "../../lib/steps";
import type { WorkRow as Work } from "../../state/transcriptRows";
import { useChat, wasFoundIn, type Chat } from "../../state/transcripts";
import { Step } from "./Step";
import { StepBody } from "./StepBody";
import { useUnfolding } from "./unfolding";
import { WorkPictures } from "./WorkPictures";

/** What the agent did between two things it said, in one line: what it is on while it works, then what it was. It opens onto its steps. */
export function WorkRow({ sessionId, row }: { sessionId: string; row: Work }) {
  const [open, turn] = useUnfolding(sessionId, `row ${row.id}`, wasFoundIn(sessionId, row.id));
  const words = useChat(sessionId, (chat) => workText(row.steps.flatMap((id) => chat.blocks.get(id) ?? []), row.live, row.ms));
  const failed = useChat(sessionId, (chat) => !row.live && allFailed(chat, row.steps));
  // One step is that step: there is nothing to unfold but what it holds.
  const single = row.steps.length === 1 && !row.live ? row.steps[0]! : null;
  const opens = useChat(sessionId, (chat) => single === null || stepOpens(chat.blocks.get(single)!));
  const line = (
    <>
      {row.live && <Spinner />}
      <span className="min-w-0 truncate">{words}</span>
    </>
  );
  if (!opens) return <div className={`talk-work ${failed ? "text-bad" : ""}`}>{line}</div>;
  return (
    <>
      <button type="button" aria-expanded={open} onClick={turn} className={`talk-work chat-opens ${failed ? "text-bad" : ""}`}>
        {line}
        <Icon name="chevron-right" size={13} className="chat-chevron" />
      </button>
      {open && (
        <div className="chat-opened">
          {single ? (
            <StepBody sessionId={sessionId} blockId={single} />
          ) : (
            <ul className="talk-steps">
              {row.steps.map((id) => (
                <Step key={id} sessionId={sessionId} blockId={id} />
              ))}
            </ul>
          )}
        </div>
      )}
      {!open && <WorkPictures sessionId={sessionId} steps={row.steps} />}
    </>
  );
}

/** Red says that nothing of it worked. One that failed on the way says so on its own line. */
function allFailed({ blocks }: Chat, steps: readonly string[]): boolean {
  const tools = steps.flatMap((id) => (blocks.get(id)?.tool ? [blocks.get(id)!] : []));
  return tools.length > 0 && tools.every(stepFailed);
}
