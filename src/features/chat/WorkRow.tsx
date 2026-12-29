import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { DrawerHead } from "../../kit/DrawerHead";
import { Icon } from "../../kit/Icon";
import { POPUP } from "../../kit/popup";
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
import { useSteady } from "./useSteady";
import { Since } from "./Working";
import { WorkPictures } from "./WorkPictures";

/** Under this it was at once, which goes without saying. */
const WORTH_MS = 1000;

/**
 * What the agent did between two things it said, in one line: the step it is on, or the last one. It opens onto all of them, that one among them,
 * over the chat and not in it, so what is under it does not move; the line stays as it is, with how many they are and how long they took. A lone
 * step opens onto what it holds, in the same place.
 */
export function WorkRow({ sessionId, row }: { sessionId: string; row: Work }) {
  const { id, steps, live, ms, cut } = row;
  const cwd = folderOf(sessionId)?.cwd ?? "";
  const [over, setOver] = useState(() => wasFoundIn(sessionId, id));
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
  const line = (
    <>
      <Step sessionId={sessionId} told={steady} />
      {!lone && (over || (spans.length > 1 && !cut)) && <span className="work-end">{many}</span>}
      {live ? <Since at={since} /> : time && <span className="work-end">{time}</span>}
    </>
  );
  if (!opens) return <div className="talk-work">{line}</div>;
  return (
    <>
      <Popover.Root open={over} onOpenChange={setOver}>
        <Popover.Trigger className="talk-work chat-opens">
          {line}
          <Icon name="chevron-right" size={13} className="chat-chevron" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} className="no-drag z-40">
            <Popover.Popup aria-label={lone ? "Step" : "Steps"} initialFocus={(by) => by === "keyboard"} className={`${POPUP} work-panel max-w-(--available-width) [--card:var(--raised)]`}>
              <DrawerHead title="" />
              <div className="work-steps">
                {lone ? <StepBody sessionId={sessionId} blockId={shown} /> : <Timeline sessionId={sessionId} spans={spans} now={live ? shown : null} cwd={cwd} />}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <WorkPictures sessionId={sessionId} steps={steps} />
    </>
  );
}
