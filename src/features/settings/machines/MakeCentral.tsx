import { useEffect, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { Icon, type IconName } from "../../../kit/Icon";
import { QrCode } from "../../../kit/QrCode";
import { Spinner } from "../../../kit/Signal";
import { StepStage } from "../../../kit/Steps";
import { LOCAL } from "../../../lib/client/registry";
import { useCentral, useCentralMove, type Move } from "../../../state/centralMove";
import { keepConnectors } from "../../../state/connectors";
import { useKeeper, useMachinesSeen, type MachineNow } from "../../../state/machineList";
import { NOBODY, useLooks } from "../../../state/looks";
import { usePhone } from "../../../state/phone";
import { Doing } from "./Doing";
import { Handover } from "./Handover";
import { Step } from "./Step";

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** Whether the person has their phone set up. */
function useHasPhone(): boolean {
  const looked = useLooks((state) => state.look !== "real");
  const keeper = useKeeper();
  return usePhone((state) => state.of[looked ? NOBODY : (keeper ?? "")]?.on ?? false);
}

/** Makes another machine their Central: what it means, how it goes and what it came to. It goes on if it is closed. */
export function MakeCentral({ machine, open, onDone }: { machine: MachineNow; open: boolean; onDone: () => void }) {
  const move = useCentralMove((state) => (state.move?.to === machine.id ? state.move : null));
  const acts = useCentralMove((state) => state.acts);
  const central = useCentral();
  const from = useMachinesSeen().find(({ id }) => id === (move?.from ?? central));
  useEffect(() => {
    if (open) keepConnectors(LOCAL);
  }, [open]);
  const stage = move?.state ?? "asked";
  const shut = () => {
    onDone();
    acts?.end();
  };
  const go = () => {
    if (stage === "stuck") acts?.again();
    else if (stage !== "asked") shut();
    else if (from) acts?.begin(from.id, machine, from.standing === "on");
  };
  return (
    <Dialog
      open={open && from !== undefined}
      label="Make Central"
      width={440}
      tall={480}
      head={<DialogTitle>Make Central</DialogTitle>}
      foot={
        <DialogFoot lined problem={null} notice={null}>
          <Button key={stage} data-first autoFocus small look={stage === "going" ? "quiet" : "main"} onClick={go}>
            {stage === "asked" ? "Make Central" : stage === "stuck" ? "Try again" : stage === "going" ? "Close" : "Done"}
          </Button>
        </DialogFoot>
      }
      onSubmit={go}
      onLeave={shut}
      asks={none}
      goesOn={() => false}
    >
      {from && <StepStage of={stage} back={false}>{move ? <Moving from={from} to={machine} move={move} onGo={go} /> : <Asked from={from} to={machine} onGo={go} />}</StepStage>}
    </Dialog>
  );
}

type Between = { from: MachineNow; to: MachineNow; onGo: () => void };

function Asked({ from, to, onGo }: Between) {
  const phone = useHasPhone();
  const on = from.standing === "on";
  return (
    <Step words={`Use ${to.name} as Central?`} line="Central keeps your connectors and your list of workspaces for all your machines." art={<Handover from={from} to={to} state="asked" />} onGo={onGo}>
      <ul className="mx-auto flex max-w-84 flex-col gap-2.5">
        <Fact icon="connectors">{on ? "Your connectors move there and stay signed in" : `${from.name} is off, so your connectors pause until it is on again`}</Fact>
        <Fact icon="server">Keep {to.name} on: your other machines need it</Fact>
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
  const art = <Handover from={from} to={to} state={state} />;
  if (state === "stuck") return <Step words="Move not finished" line={`${from.name} stopped answering. Your connectors are paused until the move ends.`} art={art} onGo={onGo} />;
  if (state === "done")
    return (
      <Step words={`${to.name} is Central`} line={!on ? `Your connectors come back when ${from.name} is on again.` : phone ? "Scan this with your phone, which has a new address." : "Your connectors are there, signed in."} art={art} onGo={onGo}>
        {phone && (
          <div className="flex justify-center">
            <QrCode text={phone} label="Code to scan with your phone" size={148} />
          </div>
        )}
      </Step>
    );
  const parts = on ? ["Pause your connectors", `Move them to ${to.name}`, "Tell your other machines"] : [`Give ${to.name} your workspaces`, "Tell your other machines"];
  return (
    <Step words={`Moving to ${to.name}`} art={art} onGo={onGo}>
      <Doing steps={parts.map((name, at) => ({ name, state: at < over ? "done" : at === over ? "doing" : "todo", part: null }))} />
    </Step>
  );
}

/** On the page of the one it goes to, while that is under way or was cut short. */
export function MoveNote({ machine, onOpen }: { machine: MachineNow; onOpen: () => void }) {
  const move = useCentralMove((state) => (state.move?.to === machine.id ? state.move : null));
  const from = useMachinesSeen().find(({ id }) => id === move?.from);
  if (!move || move.state === "done") return null;
  const stuck = move.state === "stuck";
  return (
    <div role={stuck ? "alert" : "status"} className="mt-7 flex items-center gap-3 rounded-r3 bg-card p-3.5 shadow-lift">
      {!stuck && <Spinner />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-t1">{stuck ? "Move not finished" : `Moving Central to ${machine.name}`}</span>
        <span className="text-label text-pretty wrap-anywhere text-t3">{stuck ? `${from?.name ?? "The other one"} stopped answering. Your connectors are paused until the move ends.` : "Your connectors are paused until the move ends."}</span>
      </span>
      <Button
        small
        onClick={() => {
          if (stuck) useCentralMove.getState().acts?.again();
          onOpen();
        }}
      >
        {stuck ? "Try again" : "Show"}
      </Button>
    </div>
  );
}
