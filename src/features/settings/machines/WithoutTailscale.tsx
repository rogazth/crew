import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { CommandLine } from "../../../kit/CommandLine";
import { Empty } from "../../../kit/Empty";
import { WaitLine } from "../../../kit/WaitLine";
import { openUrl } from "../../../lib/host";
import type { TailscaleStep } from "../../../lib/protocol";
import { cancelTailscale, DOWNLOAD, useTailscaleSetup } from "../../../state/tailscaleSetup";
import { Drawing } from "../drawings/Drawing";
import { TailscaleMark } from "../network/TailscaleMark";
import { useElsewhere } from "../network/useElsewhere";
import { canLeave, isAsking, isOutside, pressOf, waitOf, type Lack } from "./tailscaleWay";

/** All there is in Devices until this computer is in the person's Tailscale: what it is for, and the way to it. Pressed, the button leaves its place to
 *  the line that says what goes on, and is back when it is the person's turn to press: nothing around it moves. Once nothing is lacking the page goes
 *  on by itself. */
export function WithoutTailscale({ lack }: { lack: Lack }) {
  const { step, problem, asked } = useTailscaleSetup();
  const outside = isOutside(step);
  const [awaited, open] = useElsewhere(`${lack}:${step?.kind ?? ""}`, outside);
  const { words, go } = pressOf(lack, step, problem);
  const waits = asked || (awaited && !problem) || (step !== null && !outside && !isAsking(step));
  return (
    <Empty of="page" lead={<Drawing of="computers" />} title="Connect your computers and your phone">
      <div className="relative flex h-8 w-84 max-w-full items-center justify-center">
        {waits ? (
          <WaitLine {...waitOf(lack, step, asked)} />
        ) : (
          <Press onPress={() => open(go)}>
            {!isAsking(step) && <TailscaleMark />}
            {words}
          </Press>
        )}
        <div className="absolute inset-x-0 top-full flex flex-col items-center gap-2 pt-3">
          {step && <Under step={step} />}
          {problem && !asked && <Problem of={lack}>{problem}</Problem>}
        </div>
      </div>
    </Empty>
  );
}

/** Where the keys were when it was pressed: they are back on it with it, unless they have gone elsewhere since. */
let hadKeys = false;

function Press({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (hadKeys && document.activeElement === document.body) button.current!.focus({ preventScroll: true });
    hadKeys = false;
  }, []);
  return (
    <Button
      ref={button}
      look="main"
      onClick={() => {
        hadKeys = true;
        onPress();
      }}
    >
      {children}
    </Button>
  );
}

function Under({ step }: { step: TailscaleStep }) {
  return (
    <>
      {isAsking(step) && <p className="leading-5 text-balance text-t2 select-text">Only an administrator can change Tailscale on this computer</p>}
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
