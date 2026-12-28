import { useEffect, useRef, useState } from "react";
import { Button } from "../../../kit/Button";
import { Dialog, DialogBack, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { StepStage } from "../../../kit/Steps";
import { PRETENDS } from "../../../lib/pretend";
import { chooseAgain, endAdding, portIn, setUp, startAdding, targetIn, useAdding } from "../../../state/machineAdding";
import { backToWorkspace, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { InTailscale } from "../network/InTailscale";
import { useChoices } from "./choices";
import { ChooseStep } from "./ChooseStep";
import { useQuestion } from "./question";
import { ReadyStep } from "./ReadyStep";
import { SetupStep } from "./SetupStep";

/** Out of it: to the workspace it was wanted for, or to the list, with the keys on the one that was made. */
function shut(from: string | null = useAdding.getState().made?.id ?? null) {
  if (useSettings.getState().errand !== null) return backToWorkspace(from);
  useSettings.setState({ inside: null, from });
}

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** A computer is added in steps: which one of those in the person's Tailscale, what is done for it, and that it is there. */
export function AddMachine({ open }: { open: boolean }) {
  const adding = useAdding();
  const { stage, trouble, port, ending, problem, shares, net } = adding;
  const { none: nobody } = useChoices();
  const asks = useQuestion();
  const errand = useSettings((state) => state.errand);
  const place = useWorkspaces((state) => state.list.find(({ id }) => id === errand)?.name);
  useEffect(() => (open ? startAdding() : undefined), [open]);
  const able = portIn(port) !== null && (stage === "choose" ? targetIn(adding) !== null : trouble !== null);
  // It goes on that workspace, unless it was found out that it can’t.
  const goesOn = errand !== null && (PRETENDS || shares !== false);

  // While it is set up it is as high as what it comes from, also once something failed: it does not shrink to grow again.
  const step = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState(0);

  const end = async () => (await endAdding(errand)) && shut();
  const go = () => {
    if (stage === "done") void end();
    else if (able) {
      setFrom(step.current!.offsetHeight);
      void setUp();
    }
  };
  const back = () => void chooseAgain();
  return (
    <Dialog
      open={open}
      label="Add computer"
      width={480}
      tall={600}
      head={asks && <DialogTitle>{asks}</DialogTitle>}
      foot={
        <DialogFoot
          lined
          problem={problem}
          notice={null}
          start={
            stage === "setup" && trouble ? (
              <DialogBack onClick={back} />
            ) : stage === "setup" ? (
              <Button small look="quiet" className="-ml-2.5" onClick={back}>
                Cancel
              </Button>
            ) : stage === "choose" && net?.state === "running" && !nobody ? (
              <InTailscale look="quiet" className="-ml-2.5" />
            ) : null
          }
        >
          {stage === "choose" && nobody ? (
            <InTailscale data-first look="main" />
          ) : stage === "choose" ? (
            <Button small look="main" disabled={!able} onClick={go}>
              Continue
            </Button>
          ) : stage === "setup" ? (
            trouble && (
              <Button small look="main" disabled={!able} onClick={go}>
                Try again
              </Button>
            )
          ) : (
            <Button data-first autoFocus small look="main" busy={ending || (errand !== null && shares === null)} onClick={go}>
              {goesOn ? `Add to ${place ?? "workspace"}` : "Done"}
            </Button>
          )}
        </DialogFoot>
      }
      onSubmit={go}
      onLeave={() => (stage === "done" ? go() : shut())}
      asks={none}
      goesOn={() => useAdding.getState().made !== null || useSettings.getState().of === "workspace"}
    >
      <div ref={step}>
        <StepStage of={stage} back={stage === "choose"}>
          {stage === "choose" ? <ChooseStep onGo={go} /> : stage === "setup" ? <SetupStep high={from} onGo={go} /> : <ReadyStep onGo={go} />}
        </StepStage>
      </div>
    </Dialog>
  );
}
