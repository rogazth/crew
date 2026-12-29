import { useRef, useState, type CSSProperties } from "react";
import { Icon } from "../../kit/Icon";
import { Unfold } from "../../kit/Unfold";
import { stepOpens } from "../../lib/steps";
import { shortTime } from "../../lib/time";
import { madeOf, spansOf, stepNow, toldOf } from "../../lib/work";
import { folderOf } from "../../state/composerCommands";
import type { WorkRow as Work } from "../../state/transcriptRows";
import { sessionNamed } from "../../state/sessionNames";
import { useChat, wasFoundIn } from "../../state/transcripts";
import { Step } from "./Step";
import { StepBody } from "./StepBody";
import { Timeline } from "./Timeline";
import { useShutWhen } from "./useShutWhen";
import { useSteady } from "./useSteady";
import { Since } from "./Working";
import { WorkPictures } from "./WorkPictures";

/** Under this it was at once, which goes without saying. */
const WORTH_MS = 1000;
/** How tall what a line opens gets at most, and the part of the chat's height that is the most. */
const MOST_PX = 280;
const MOST_OF_CHAT = 0.4;
/** What is left clear under it when it is brought into view. */
const AIR = 12;

/**
 * What the agent did between two things it said, in one line: the step it is on, or the last one. It opens under itself onto all of them, that
 * one among them, in the chat: what is under it goes down by as much as it holds, which is only a part of the chat, and it scrolls where it is.
 * The line stays where it is. A lone step opens onto what it holds, in the same place.
 */
export function WorkRow({ sessionId, row }: { sessionId: string; row: Work }) {
  const { id, steps, live, ms, cut } = row;
  const cwd = folderOf(sessionId)?.cwd ?? "";
  const [over, setOver] = useState(() => wasFoundIn(sessionId, id));
  const [most, setMost] = useState(MOST_PX);
  const line = useRef<HTMLButtonElement>(null);
  const says = madeOf(steps, (blocks) => {
    const step = stepNow(blocks, live);
    return { id: step.id, told: toldOf(step, live, cwd, sessionNamed) };
  });
  const { id: shown, told } = useChat(sessionId, says);
  const steady = useSteady(told);
  const spans = useChat(sessionId, madeOf(steps, (blocks, took) => spansOf(blocks, live, ms, took)));
  const since = useChat(sessionId, ({ blocks }) => blocks.get(steps[0]!)?.at);
  const lone = !live && !cut && spans.length < 2;
  const opens = useChat(sessionId, ({ blocks }) => !lone || stepOpens(blocks.get(shown)!));
  const many = cut ? "Steps" : `${spans.length} ${spans.length === 1 ? "step" : "steps"}`;
  const time = !cut && ms !== null && ms >= WORTH_MS ? shortTime(ms) : "";
  useShutWhen(over, () => setOver(false), id, line);
  const turn = () => {
    const view = line.current?.closest<HTMLElement>(".talk-view");
    if (!over && view) {
      setMost(Math.round(Math.min(MOST_PX, view.clientHeight * MOST_OF_CHAT)));
      showItself(line.current!, view);
    }
    setOver(!over);
  };
  const words = (
    <>
      <Step sessionId={sessionId} told={steady} />
      {!lone && (over || (spans.length > 1 && !cut)) && <span className="work-end">{many}</span>}
      {live ? <Since at={since} /> : time && <span className="work-end">{time}</span>}
    </>
  );
  if (!opens) return <div className="talk-work">{words}</div>;
  return (
    <>
      <button ref={line} type="button" data-work={id} aria-expanded={over} className="talk-work chat-opens" onClick={turn}>
        {words}
        <Icon name="chevron-right" size={13} className="chat-chevron" />
      </button>
      <Unfold open={over} data-work={id} role="group" aria-label={lone ? "Step" : "Steps"} className="work-panel" style={{ "--steps-most": `${most}px` } as CSSProperties}>
        <div className="work-steps">
          {lone ? <StepBody sessionId={sessionId} blockId={shown} /> : <Timeline sessionId={sessionId} spans={spans} now={live ? shown : null} cwd={cwd} />}
        </div>
      </Unfold>
      <WorkPictures sessionId={sessionId} steps={steps} />
    </>
  );
}

/** Once what a line opens has grown, the chat goes down just as far as it takes to see all of it, and never so far that the line is out of sight. */
function showItself(line: HTMLElement, view: HTMLElement) {
  setTimeout(() => {
    const panel = line.nextElementSibling;
    if (!(panel instanceof HTMLElement) || !line.isConnected) return;
    const [at, box] = [panel.getBoundingClientRect(), view.getBoundingClientRect()];
    const lack = at.bottom - (box.bottom - AIR);
    const room = line.getBoundingClientRect().top - (box.top + AIR);
    if (lack > 0 && room > 0) view.scrollBy({ top: Math.min(lack, room), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, 200);
}
