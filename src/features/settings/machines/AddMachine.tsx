import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { StepStage } from "../../../kit/Steps";
import { PRETENDS } from "../../../lib/pretend";
import { chooseAgain, endAdding, portIn, setUp, startAdding, targetIn, useAdding } from "../../../state/machineAdding";
import { leavePhone, startPhone, usePhoneStep } from "../../../state/phoneAdding";
import { usePhoneDoor } from "../../../state/phones";
import { backToWorkspace, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { Looks } from "../Looks";
import { getTailscale, openGuide } from "../network/tailscale";
import { PhoneReady, PhoneSetup } from "../phone/PhoneSetup";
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

/** A device is added in steps: which one of those in the person's Tailscale, what is done for it, and that it is there. */
export function AddMachine({ open }: { open: boolean }) {
  const adding = useAdding();
  const { stage, trouble, port, ending, problem, shares, net, picked } = adding;
  const step = usePhoneStep();
  const door = usePhoneDoor();
  const { phones, machine, none: nobody } = useChoices();
  const asks = useQuestion();
  const errand = useSettings((state) => state.errand);
  const place = useWorkspaces((state) => state.list.find(({ id }) => id === errand)?.name);
  useEffect(() => (open ? startAdding() : undefined), [open]);
  const at = step ? (step.done ? 2 : 1) : stage === "choose" ? 0 : stage === "setup" ? 1 : 2;
  const phone = phones.find(({ id }) => id === picked);
  const able = portIn(port) !== null && (stage === "choose" ? phone !== undefined || targetIn(adding) !== null : trouble !== null);
  // It goes on that workspace, unless it was found out that it can’t.
  const goesOn = errand !== null && (PRETENDS || shares !== false);

  const end = async () => (await endAdding(errand)) && shut();
  const go = () => {
    if (step) {
      if (step.done) shut(step.phone.id);
    } else if (stage === "done") void end();
    else if (!able) return;
    else if (stage === "choose" && phone && door !== null) startPhone(door, phone);
    else void setUp();
  };
  const back = step ? (step.done ? null : leavePhone) : stage === "setup" ? () => void chooseAgain() : null;
  const running = !step && stage === "setup" && !trouble;
  return (
    <Dialog
      open={open}
      label={machine ? "Add machine" : "Add device"}
      width={480}
      tall={600}
      head={asks && <DialogTitle>{asks}</DialogTitle>}
      foot={
        <DialogFoot
          lined
          problem={problem}
          notice={null}
          start={
            back && (
              <Button small {...(running ? {} : { icon: "chevron-left", className: "pl-1.5!" })} onClick={back}>
                {running ? "Cancel" : "Back"}
              </Button>
            )
          }
        >
          {at === 0 && net?.state === "missing" ? (
            <Button data-first small look="main" onClick={getTailscale}>
              Get Tailscale
            </Button>
          ) : at === 0 && nobody ? (
            <Button data-first small look="main" onClick={() => openGuide(machine)}>
              How to add one
            </Button>
          ) : at === 0 ? (
            <Button small look="main" disabled={!able} onClick={go}>
              Continue
            </Button>
          ) : null}
          {!step && stage === "setup" && trouble && (
            <Button small look="main" disabled={!able} onClick={go}>
              Try again
            </Button>
          )}
          {at === 2 && (
            <Button data-first autoFocus small look="main" busy={!step && (ending || (errand !== null && shares === null))} onClick={go}>
              {goesOn ? `Add to ${place ?? "workspace"}` : "Done"}
            </Button>
          )}
        </DialogFoot>
      }
      onSubmit={go}
      onLeave={() => (step?.done || stage === "done" ? go() : shut())}
      asks={none}
      goesOn={() => useAdding.getState().made !== null || useSettings.getState().of === "workspace"}
    >
      <StepStage of={step ? `phone ${at}` : stage} back={at === 0}>
        {step ? (
          step.done ? (
            <PhoneReady step={step} onGo={go} />
          ) : (
            <PhoneSetup step={step} onGo={go} />
          )
        ) : stage === "choose" ? (
          <ChooseStep onGo={go} />
        ) : stage === "setup" ? (
          <SetupStep onGo={go} />
        ) : (
          <ReadyStep onGo={go} />
        )}
      </StepStage>
      {/* Not once one is on its way: what is acted out would end as if it were there. */}
      {at === 0 && <Looks inside />}
    </Dialog>
  );
}
