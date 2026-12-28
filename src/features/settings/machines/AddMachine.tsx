import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Dialog, DialogFoot } from "../../../kit/Dialog";
import { StepBars, StepStage } from "../../../kit/Steps";
import { openUrl } from "../../../lib/host";
import { PRETENDS } from "../../../lib/pretend";
import { chooseAgain, endAdding, portIn, setUp, startAdding, targetIn, useAdding } from "../../../state/machineAdding";
import { backToWorkspace, useSettings } from "../../../state/settings";
import { useLooks } from "../../../state/looks";
import { useWorkspaces } from "../../../state/workspaces";
import { Looks } from "../Looks";
import { DOWNLOAD } from "../network/tailscale";
import { ChooseStep } from "./ChooseStep";
import { ReadyStep } from "./ReadyStep";
import { SetupStep } from "./SetupStep";

const STEPS = ["Machine", "Set up", "Ready"];

/** Out of it: to the workspace it was wanted for, or to the list, with the keys on the one that was made. */
function shut() {
  const { errand } = useSettings.getState();
  const { made } = useAdding.getState();
  if (errand !== null) return backToWorkspace(made?.id ?? null);
  useSettings.setState({ inside: null, from: made?.id ?? null });
}

/** Its page, where it is got. What is under way there is seen here once it is. */
function getTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.join();
  else void openUrl(DOWNLOAD);
}

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** A machine is added in steps: how to reach it, what is done on it, and what it is called. It is one of those in the person's Tailscale. */
export function AddMachine({ open }: { open: boolean }) {
  const adding = useAdding();
  const { stage, trouble, port, ending, problem, shares, net } = adding;
  const errand = useSettings((state) => state.errand);
  const place = useWorkspaces((state) => state.list.find(({ id }) => id === errand)?.name);
  useEffect(() => (open ? startAdding() : undefined), [open]);
  const at = stage === "choose" ? 0 : stage === "setup" ? 1 : 2;
  const able = portIn(port) !== null && (stage === "choose" ? targetIn(adding) !== null : trouble !== null);
  // It goes on that workspace, unless it was found out that it can’t.
  const goesOn = errand !== null && (PRETENDS || shares !== false);

  const end = async () => (await endAdding(errand)) && shut();
  const go = () => {
    if (stage === "done") void end();
    else if (able) void setUp();
  };
  return (
    <Dialog
      open={open}
      label="Add machine"
      width={480}
      tall={560}
      head={<StepBars steps={STEPS} now={at} onGo={stage === "setup" ? () => void chooseAgain() : null} />}
      foot={
        <DialogFoot
          lined
          problem={problem}
          notice={null}
          start={
            stage === "setup" && (
              <Button small {...(trouble ? { icon: "chevron-left", className: "pl-1.5!" } : {})} onClick={() => void chooseAgain()}>
                {trouble ? "Back" : "Cancel"}
              </Button>
            )
          }
        >
          {stage === "choose" &&
            (net?.state === "missing" ? (
              <Button data-first small look="main" onClick={getTailscale}>
                Get Tailscale
              </Button>
            ) : (
              <Button small look="main" disabled={!able} onClick={go}>
                Continue
              </Button>
            ))}
          {stage === "setup" && trouble && (
            <Button small look="main" disabled={!able} onClick={go}>
              Try again
            </Button>
          )}
          {stage === "done" && (
            <Button data-first autoFocus small look="main" busy={ending || (errand !== null && shares === null)} onClick={go}>
              {goesOn ? `Add to ${place ?? "workspace"}` : "Done"}
            </Button>
          )}
        </DialogFoot>
      }
      onSubmit={go}
      onLeave={() => (stage === "done" ? void end() : shut())}
      asks={none}
      goesOn={() => useAdding.getState().made !== null || useSettings.getState().of === "workspace"}
    >
      <StepStage of={stage} back={stage === "choose"}>
        {stage === "choose" ? <ChooseStep onGo={go} /> : stage === "setup" ? <SetupStep onGo={go} /> : <ReadyStep onGo={go} />}
      </StepStage>
      {/* Not once one is on its way: what is acted out would end as if it were there. */}
      {stage === "choose" && <Looks inside />}
    </Dialog>
  );
}
