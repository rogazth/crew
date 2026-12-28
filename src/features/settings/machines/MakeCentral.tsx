import { useEffect, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Card } from "../../../kit/Card";
import { Dialog, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { Icon, type IconName } from "../../../kit/Icon";
import { QrCode } from "../../../kit/QrCode";
import { StepStage } from "../../../kit/Steps";
import { useCentral, useCentralAsk, useCentralMove, type Move } from "../../../state/centralMove";
import { useMachinesSeen, useSaidHere, type MachineNow } from "../../../state/machineList";
import { usePhoneStatus } from "../../../state/phone";
import { Drawing } from "../drawings/Drawing";
import { Doing } from "./Doing";
import { MachineTile } from "./MachineTile";
import { PickMachine } from "./PickMachine";
import { Step } from "./Step";

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** Another machine becomes the main one: which, what that means, how it goes and what it came to. It goes on if it is closed. */
export function MakeCentral() {
  const { open, to: picked } = useCentralAsk();
  const { move, acts } = useCentralMove();
  const central = useCentral();
  const machines = useMachinesSeen();
  const from = machines.find(({ id }) => id === (move?.from ?? central));
  const to = machines.find(({ id }) => id === (move?.to ?? picked) && id !== from?.id);
  const stage = move?.state ?? "asked";
  // What it was opened over goes: so does it.
  useEffect(() => shut, []);
  const go = () => {
    if (stage === "stuck") acts?.again();
    else if (stage !== "asked") shut();
    else if (from && to?.standing === "on") acts?.begin(from.id, to, from.standing === "on");
  };
  return (
    <Dialog
      open={open && from !== undefined}
      label="Change main computer"
      width={440}
      tall={560}
      head={<DialogTitle>Change main computer</DialogTitle>}
      foot={
        <DialogFoot lined problem={null} notice={null}>
          <Button key={stage} data-first={stage !== "asked" || to ? true : undefined} autoFocus={stage !== "asked"} small look={stage === "going" ? "quiet" : "main"} className={stage === "going" ? "-mr-2.5" : ""} disabled={stage === "asked" && to?.standing !== "on"} onClick={go}>
            {stage === "asked" ? "Make main computer" : stage === "stuck" ? "Try again" : stage === "going" ? "Close" : "Done"}
          </Button>
        </DialogFoot>
      }
      onSubmit={go}
      onLeave={shut}
      asks={none}
      // CentralNote takes them, on the one it is now.
      goesOn={() => useCentralMove.getState().move?.state === "done"}
    >
      {from && (
        <StepStage of={stage} back={false}>
          {move && to ? <Moving from={from} to={to} move={move} onGo={go} /> : <Asked from={from} to={to} machines={machines} onGo={go} />}
        </StepStage>
      )}
    </Dialog>
  );
}

const shut = () => useCentralAsk.setState({ open: false });

type Between = { from: MachineNow; to: MachineNow; onGo: () => void };

/** All in one screen, the same whoever is picked. */
function Asked({ from, to, machines, onGo }: { from: MachineNow; to: MachineNow | undefined; machines: readonly MachineNow[]; onGo: () => void }) {
  const phone = usePhoneStatus()?.on;
  const here = useSaidHere();
  const starts = (from.standing === "on" ? from : machines.find(({ standing }) => standing === "on"))?.id;
  return (
    <Step line="It keeps your workspaces and connectors for all your devices" onGo={onGo}>
      <Card role="radiogroup" aria-label="Main computer" className="max-h-80 flex-none overflow-y-auto [scrollbar-width:none]">
        {machines.map(({ id, name, local, standing, how }) => (
          <PickMachine
            key={id}
            tile={<MachineTile local={local} off={standing === "off"} size={32} />}
            name={name}
            tag={id === from.id ? "Now" : undefined}
            line={local && here ? "This computer" : how}
            on={id === (to ?? from).id}
            disabled={standing !== "on"}
            first={!to && id === starts}
            onPick={() => useCentralAsk.setState({ to: id })}
          />
        ))}
      </Card>
      <ul className="mt-4 flex flex-col gap-2">
        <Fact icon="connectors">{from.standing === "on" ? "Your connectors move there and stay signed in" : `Your connectors stay paused until ${from.name} is on again`}</Fact>
        <Fact icon="server">Leave it on: your other devices need it</Fact>
        {phone && <Fact icon="phone">Your phone gets a new code to scan</Fact>}
      </ul>
    </Step>
  );
}

const Fact = ({ icon, children }: { icon: IconName; children: ReactNode }) => (
  <li className="flex gap-2.5 leading-5 text-t1">
    <Icon name={icon} size={16} className="mt-0.5 flex-none text-t3" />
    <span className="min-w-0 text-pretty wrap-anywhere">{children}</span>
  </li>
);

function Moving({ from, to, move: { state, over, phone }, onGo }: Between & { move: Move }) {
  const on = from.standing === "on";
  if (state === "stuck") return <Step words="Move not finished" line={`${from.name} stopped answering. Your connectors are paused until the move ends.`} art={<Drawing of="unplugged" />} onGo={onGo} />;
  if (state === "done")
    return (
      <Step words={`${to.name} is your main computer`} line={!on ? `Your connectors come back when ${from.name} is on again.` : phone ? "Scan this with your phone, which has a new address." : "Your connectors are there, signed in."} art={phone ? <QrCode text={phone} label="Code to scan with your phone" size={184} /> : <Drawing of="central" />} onGo={onGo} />
    );
  const parts = on ? ["Pause your connectors", `Move them to ${to.name}`, "Tell your other devices"] : [`Give ${to.name} your workspaces`, "Tell your other devices"];
  return (
    <Step words={`Moving to ${to.name}`} art={<Drawing of="central" />} onGo={onGo}>
      <div className="mx-auto w-64 max-w-full">
        <Doing steps={parts.map((name, at) => ({ name, state: at < over ? "done" : at === over ? "doing" : "todo", part: null }))} />
      </div>
    </Step>
  );
}
