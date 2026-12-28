import { Icon } from "../../kit/Icon";
import { stepOpens } from "../../lib/steps";
import { madeOf, nowDoing, summedUp, type Phrase } from "../../lib/work";
import type { WorkRow as Work } from "../../state/transcriptRows";
import { useChat, wasFoundIn } from "../../state/transcripts";
import { Chapters } from "./Chapters";
import { StepTile } from "./StepTile";
import { endsTurn } from "./turn";
import { useUnfolding } from "./unfolding";
import { WorkNow } from "./WorkNow";
import { WorkPictures } from "./WorkPictures";

const CUT: Phrase = { text: "Worked", bad: "", marks: [] };

/** What the agent did between two things it said, in one line: what it is on while it works, then what it was. It opens onto what it did, by kinds. */
export function WorkRow({ sessionId, row }: { sessionId: string; row: Work }) {
  const { id, steps, live, ms, cut } = row;
  const [open, turn] = useUnfolding(sessionId, `row ${id}`, wasFoundIn(sessionId, id));
  const ended = useChat(sessionId, (chat) => !live && endsTurn(chat, id));
  const says = madeOf(steps, (blocks) => (live ? nowDoing(blocks) : cut ? CUT : summedUp(blocks, ms, ended)));
  const phrase = useChat(sessionId, says);
  const opens = useChat(sessionId, (chat) => live || cut || steps.length > 1 || stepOpens(chat.blocks.get(steps[0]!)!));
  const line = live ? (
    <WorkNow sessionId={sessionId} now={phrase} />
  ) : (
    <>
      {phrase.marks.length > 0 && (
        <span className="flex flex-none gap-[3px]">
          {phrase.marks.map((mark, at) => (
            <StepTile key={at} sessionId={sessionId} mark={mark} />
          ))}
        </span>
      )}
      {phrase.text && (
        <span className="min-w-0 truncate">
          {phrase.text}
          {phrase.bad && "."}
        </span>
      )}
      {phrase.bad && <span className="-ml-1 max-w-full flex-none truncate text-bad"> {phrase.bad}</span>}
    </>
  );
  if (!opens) return <div className="talk-work">{line}</div>;
  return (
    <>
      <button type="button" aria-expanded={open} onClick={turn} className="talk-work chat-opens">
        {line}
        <Icon name="chevron-right" size={13} className="chat-chevron" />
      </button>
      {open && (
        <div className="chat-opened">
          <Chapters sessionId={sessionId} steps={steps} />
        </div>
      )}
      {!open && <WorkPictures sessionId={sessionId} steps={steps} />}
    </>
  );
}
