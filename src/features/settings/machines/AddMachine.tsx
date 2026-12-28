import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Dialog, DialogFoot } from "../../../kit/Dialog";
import { StepBars, StepStage } from "../../../kit/Steps";
import { openUrl } from "../../../lib/host";
import { isPhoneId } from "../../../lib/phones";
import { PRETENDS } from "../../../lib/pretend";
import { useLooks } from "../../../state/looks";
import { chooseAgain, endAdding, NEW_ONES, portIn, setUp, showComputer, startAdding, targetIn, useAdding } from "../../../state/machineAdding";
import { leavePhone, phoneHas, startPhone, usePhoneStep, usePhoneWay } from "../../../state/phoneAdding";
import { phonesThere, usePhoneDoor } from "../../../state/phones";
import { backToWorkspace, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { Looks } from "../Looks";
import { DOWNLOAD } from "../network/tailscale";
import { PhoneReady, PhoneSetup } from "../phone/PhoneSetup";
import { ChooseStep } from "./ChooseStep";
import { ReadyStep } from "./ReadyStep";
import { SetupStep } from "./SetupStep";

/** Out of it: to the workspace it was wanted for, or to the list, with the keys on the one that was made. */
function shut(from: string | null = useAdding.getState().made?.id ?? null) {
  if (useSettings.getState().errand !== null) return backToWorkspace(from);
  useSettings.setState({ inside: null, from });
}

/** Its page, where it is got. What is under way there is seen here once it is. */
function getTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.join();
  else void openUrl(DOWNLOAD);
}

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** A device is added in steps: which one, what is done on it, and that it is there. It is one of those in the person's Tailscale, or gets into it here.
 *  `phone`: it is known to be one, and not which. */
export function AddMachine({ open, phone }: { open: boolean; phone: boolean }) {
  const adding = useAdding();
  const { stage, trouble, port, ending, problem, shares, net, picked, computer } = adding;
  const step = usePhoneStep();
  const door = usePhoneDoor();
  const errand = useSettings((state) => state.errand);
  const place = useWorkspaces((state) => state.list.find(({ id }) => id === errand)?.name);
  useEffect(() => (open ? startAdding() : undefined), [open]);
  useEffect(() => {
    if (open && phone && door !== null && !usePhoneWay.getState().way) startPhone(door, null);
  }, [open, phone, door]);
  const at = step ? (step.done ? 2 : 1) : stage === "choose" ? 0 : stage === "setup" ? 1 : 2;
  const other = picked !== null && (isPhoneId(picked) || Object.values(NEW_ONES).includes(picked));
  const able = step ? step.far === 2 : portIn(port) !== null && (stage === "choose" ? !computer && (other || targetIn(adding) !== null) : trouble !== null);
  // It goes on that workspace, unless it was found out that it can’t.
  const goesOn = errand !== null && (PRETENDS || shares !== false);

  const end = async () => (await endAdding(errand)) && shut();
  const go = () => {
    if (step?.done) shut(step.found?.id ?? null);
    else if (step) {
      if (able) phoneHas(true);
    }
    else if (stage === "done") void end();
    else if (!able) return;
    else if (stage === "setup" || !other) void setUp();
    else if (picked === NEW_ONES.computer) showComputer(true);
    else if (door !== null) startPhone(door, phonesThere().find(({ id }) => id === picked) ?? null);
  };
  // One that says it is on it and was not seen there may yet be wrong.
  const back = step ? (!step.done ? leavePhone : step.found ? null : () => phoneHas(false)) : stage === "setup" ? () => void chooseAgain() : computer ? () => showComputer(false) : null;
  const running = !step && stage === "setup" && !trouble;
  const words = errand === null ? "Device" : "Machine";
  return (
    <Dialog
      open={open}
      label={`Add ${words.toLowerCase()}`}
      width={480}
      tall={600}
      head={<StepBars steps={[words, "Set up", "Ready"]} now={at} onGo={at === 1 ? back : null} />}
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
          ) : (at === 0 && !computer) || (step && at === 1 && !step.found) ? (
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
      <StepStage of={step ? `phone ${at}` : computer && stage === "choose" ? "computer" : stage} back={at === 0 && !computer}>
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
      {at === 0 && !computer && <Looks inside />}
    </Dialog>
  );
}
