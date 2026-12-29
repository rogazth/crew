import type { ReactNode } from "react";
import type { Told } from "../../lib/work";
import { StepTile } from "./StepTile";
import { Swap } from "./Swap";
import { TalkLight } from "./TalkLight";

const ENDED = { failed: "Failed", stopped: "Stopped" };

/**
 * One thing the agent did, or is doing: what it was, and what there was to it. The line of its work is one of these, and what the line opens is
 * all of them: there what there was to it goes under, and here after. The next step takes the place of the one before it, in the same line.
 * `children`: what goes after its title.
 */
export function Step({ sessionId, told: { mark, title, detail, state }, children }: { sessionId: string; told: Told; children?: ReactNode }) {
  const words = <Swap id={title}>{title}</Swap>;
  return (
    <>
      <StepTile sessionId={sessionId} mark={mark} />
      <span className="step-words">
        <span className="step-head">
          {state === "now" ? <TalkLight className="step-title">{words}</TalkLight> : <span className="step-title">{words}</span>}
          {(state === "failed" || state === "stopped") && (
            <span className="step-ended" data-state={state}>
              {ENDED[state]}
            </span>
          )}
          {children}
        </span>
        {detail && (
          <span className="step-detail">
            <Swap id={detail}>{detail}</Swap>
          </span>
        )}
      </span>
    </>
  );
}
