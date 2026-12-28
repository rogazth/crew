import { Button } from "../../../kit/Button";
import { CommandLine } from "../../../kit/CommandLine";
import { Empty } from "../../../kit/Empty";
import { openUrl } from "../../../lib/host";
import type { TailscaleStep } from "../../../lib/protocol";
import { cancelTailscale, DOWNLOAD, useTailscaleSetup } from "../../../state/tailscaleSetup";
import { Drawing } from "../drawings/Drawing";
import { TailscaleMark } from "../network/TailscaleMark";
import { useElsewhere } from "../network/useElsewhere";
import { canLeave, isAsking, isOutside, pressOf, saysOf, type Lack } from "./tailscaleWay";

/** All there is in Devices until this computer is in the person's Tailscale: what it is for, and the way to it. It waits in the button, and what that
 *  doesn't say goes under it, where nothing has to move. Once nothing is lacking the page goes on by itself. */
export function WithoutTailscale({ lack }: { lack: Lack }) {
  const { step, problem, asked } = useTailscaleSetup();
  const outside = isOutside(step);
  const [awaited, open] = useElsewhere(`${lack}:${step?.kind ?? ""}`, outside);
  const { words, go } = pressOf(lack, step, problem);
  const works = step !== null && !outside && !isAsking(step);
  return (
    <Empty of="page" lead={<Drawing of="computers" />} title="Connect your computers and your phone">
      <div className="relative">
        {/* As wide with one word as with the other. */}
        <Button look="main" className="min-w-42" busy={awaited || works || asked} onClick={() => open(go)}>
          {isAsking(step) ? null : <TailscaleMark />}
          {words}
        </Button>
        <div className="absolute top-full left-1/2 flex w-84 max-w-[calc(100vw-48px)] -translate-x-1/2 flex-col items-center gap-2 pt-3">
          {step && <Under step={step} />}
          {problem && <Problem of={lack}>{problem}</Problem>}
        </div>
      </div>
    </Empty>
  );
}

function Under({ step }: { step: TailscaleStep }) {
  const says = saysOf(step);
  return (
    <>
      {says && (
        <p role="status" className="leading-5 text-balance text-t2 tabular-nums select-text">
          {says}
        </p>
      )}
      {step.kind === "command" || (step.kind === "permission" && step.ask === "terminal") ? <CommandLine>{step.command}</CommandLine> : null}
      {canLeave(step) && (
        <Button small look="quiet" onClick={cancelTailscale}>
          Cancel
        </Button>
      )}
    </>
  );
}

const Problem = ({ of, children }: { of: Lack; children: string }) => (
  <>
    <p role="alert" className="line-clamp-4 leading-5 text-balance wrap-anywhere text-bad select-text">
      {children}
    </p>
    {of === "missing" && (
      <Button small look="quiet" icon="external" onClick={() => void openUrl(DOWNLOAD)}>
        Download page
      </Button>
    )}
  </>
);
