import type { Phrase } from "../../lib/work";
import { useChat } from "../../state/transcripts";
import { Picture } from "./StepTile";
import { Swap } from "./Swap";
import { TalkLight } from "./TalkLight";
import { startedAt } from "./turn";
import { useSteady } from "./useSteady";
import { Since } from "./Working";

/** What the agent is on. The next thing takes the place of the one before it, in the same line. */
export function WorkNow({ sessionId, now }: { sessionId: string; now: Phrase }) {
  const { text, marks } = useSteady(now);
  const since = useChat(sessionId, startedAt);
  const mark = marks[0]!;
  return (
    <>
      <span aria-hidden className="step-tile">
        <Swap id={JSON.stringify(mark)}>
          <Picture sessionId={sessionId} mark={mark} />
        </Swap>
      </span>
      <TalkLight className="min-w-0 truncate">
        <Swap id={text}>{text}</Swap>
      </TalkLight>
      <Since at={since} />
    </>
  );
}
