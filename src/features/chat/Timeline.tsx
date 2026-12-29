import type { CSSProperties } from "react";
import { Icon } from "../../kit/Icon";
import { stepOpens } from "../../lib/steps";
import { stepTime } from "../../lib/time";
import { madeOf, toldOf, type Span } from "../../lib/work";
import { chatOf, useBlock, useChat } from "../../state/transcripts";
import { Step } from "./Step";
import { StepBody } from "./StepBody";
import { useUnfolding } from "./unfolding";
import { Since } from "./Working";

/** How many are seen before the ones that came first are asked for. One more is not worth the line. */
const LATEST = 12;

type TimelineProps = {
  sessionId: string;
  spans: readonly Span[];
  /** The step it is on. */
  now: string | null;
  cwd: string;
};

/** What the agent did, one step after the other, with how long each was of all of them. */
export function Timeline({ sessionId, spans, now, cwd }: TimelineProps) {
  const cut = spans.length > LATEST + 1 ? spans.length - LATEST : 0;
  const { found } = chatOf(sessionId);
  const [all, turn] = useUnfolding(sessionId, `earlier ${spans[0]?.id}`, spans.slice(0, cut).some(({ id }) => id === found?.block));
  const last = spans.at(-1);
  const total = last ? last.from + (last.ms ?? 0) : 0;
  return (
    <ul className="talk-steps">
      {cut > 0 && (
        <li>
          <button type="button" aria-expanded={all} onClick={turn} className="chat-line chat-opens step-earlier">
            {all ? "Show fewer" : `${cut} earlier`}
          </button>
        </li>
      )}
      {(all ? spans : spans.slice(cut)).map((span) => (
        <Line key={span.id} sessionId={sessionId} span={span} total={total} isNow={span.id === now} cwd={cwd} />
      ))}
    </ul>
  );
}

function Line({ sessionId, span: { id, ms, from }, total, isNow, cwd }: { sessionId: string; span: Span; total: number; isNow: boolean; cwd: string }) {
  const says = madeOf([id], ([block]) => (block ? toldOf(block, isNow, cwd) : null));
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
      <span aria-hidden className="step-bar">
        {ms !== null && total > 0 && <i style={{ "--from": from / total, "--part": ms / total } as CSSProperties} />}
      </span>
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
