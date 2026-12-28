import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Phrase } from "../../lib/work";
import { useChat } from "../../state/transcripts";
import { Picture } from "./StepTile";
import { TalkLight } from "./TalkLight";
import { startedAt } from "./turn";
import { Since } from "./Working";

/** What it is on stays at least this long: many calls are over before they can be read. */
const STAYS_MS = 700;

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

/** The value, as it was at most that long ago: of those that come and go meanwhile, only the last. */
function useSteady<T>(value: T): T {
  const [shown, setShown] = useState(value);
  const at = useRef(0);
  useEffect(() => {
    if (at.current === 0) at.current = performance.now();
    if (value === shown) return;
    const timer = setTimeout(
      () => {
        at.current = performance.now();
        setShown(value);
      },
      at.current + STAYS_MS - performance.now(),
    );
    return () => clearTimeout(timer);
  }, [value, shown]);
  return shown;
}

type Held = { id: string; node: ReactNode; was: ReactNode };

/** One thing in the place of another: it comes from under it as the other goes. */
function Swap({ id, children }: { id: string; children: ReactNode }) {
  const [held, setHeld] = useState<Held>({ id, node: children, was: null });
  if (held.id !== id) setHeld({ id, node: children, was: held.node });
  return (
    <span className="swap" data-moves={held.was !== null || undefined}>
      {held.was !== null && (
        <span key={`was ${id}`} aria-hidden data-was onAnimationEnd={() => setHeld((now) => ({ ...now, was: null }))}>
          {held.was}
        </span>
      )}
      <span key={id}>{children}</span>
    </span>
  );
}
