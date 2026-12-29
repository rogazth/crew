import { Icon } from "../../kit/Icon";
import { stepOpens } from "../../lib/steps";
import { stepTime } from "../../lib/time";
import { madeOf, toldOf, type Span } from "../../lib/work";
import { sessionNamed } from "../../state/sessionNames";
import { useBlock, useChat } from "../../state/transcripts";
import { Step } from "./Step";
import { StepBody } from "./StepBody";
import { useUnfolding } from "./unfolding";
import { Since } from "./Working";

type TimelineProps = {
  sessionId: string;
  spans: readonly Span[];
  /** The step it is on. */
  now: string | null;
  cwd: string;
};

/** What the agent did, one step after the other and each in one line, with how long it took. All of them: what is too long scrolls where it is shown. */
export function Timeline({ sessionId, spans, now, cwd }: TimelineProps) {
  return (
    <ul className="talk-steps">
      {spans.map((span) => (
        <Line key={span.id} sessionId={sessionId} span={span} isNow={span.id === now} cwd={cwd} />
      ))}
    </ul>
  );
}

function Line({ sessionId, span: { id, ms }, isNow, cwd }: { sessionId: string; span: Span; isNow: boolean; cwd: string }) {
  const says = madeOf([id], ([block]) => (block ? toldOf(block, isNow, cwd, sessionNamed) : null));
  const told = useChat(sessionId, says);
  const block = useBlock(sessionId, id);
  const found = useChat(sessionId, (chat) => chat.found?.block === id);
  const [open, turn] = useUnfolding(sessionId, id, found);
  if (!told || !block) return null;
  const opens = stepOpens(block);
  const line = (
    <>
      <Step sessionId={sessionId} told={told}>
        {opens && <Icon name="chevron-right" size={13} className="chat-chevron" />}
      </Step>
      <span className="step-time">{isNow ? <Since at={block.at} /> : ms !== null && stepTime(ms)}</span>
    </>
  );
  return (
    <li data-block={id} data-found={found || undefined}>
      {opens ? (
        <button type="button" aria-expanded={open} onClick={turn} className="chat-line chat-opens step-line">
          {line}
        </button>
      ) : (
        <div className="chat-line step-line">{line}</div>
      )}
      {open && opens && (
        <div className="chat-opened">
          <StepBody sessionId={sessionId} blockId={id} />
        </div>
      )}
    </li>
  );
}
