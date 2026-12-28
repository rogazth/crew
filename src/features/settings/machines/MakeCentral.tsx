import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Card } from "../../../kit/Card";
import { Dialog, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { Icon, type IconName } from "../../../kit/Icon";
import { QrCode } from "../../../kit/QrCode";
import { StepStage } from "../../../kit/Steps";
import { PRETENDS } from "../../../lib/pretend";
import { shutCentral, useCentral, useCentralAsk, useCentralMove, type Move } from "../../../state/centralMove";
import { useMachinesSeen, useSaidHere, type MachineNow } from "../../../state/machineList";
import { usePhoneStatus } from "../../../state/phone";
import { settingsOpen, useSettings } from "../../../state/settings";
import { Drawing } from "../drawings/Drawing";
import { Looks } from "../Looks";
import { sectionOf } from "../sections";
import { Doing } from "./Doing";
import { MachineTile } from "./MachineTile";
import { PickMachine } from "./PickMachine";
import { Step } from "./Step";

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** Another machine becomes the main one: which, what that means, how it goes and what it came to. While it moves there is no way out of it. */
export default function MakeCentral() {
  const { open, to: picked } = useCentralAsk();
  const { move, acts } = useCentralMove();
  const central = useCentral();
  const machines = useMachinesSeen();
  const from = machines.find(({ id }) => id === (move?.from ?? central));
  const to = machines.find(({ id }) => id === (move?.to ?? picked) && id !== from?.id);
  const stage = move?.state ?? "asked";
  // While it moves the foot goes, as what it was.
  const [foot, setFoot] = useState<Exclude<typeof stage, "going">>("asked");
  if (stage !== "going" && stage !== foot) setFoot(stage);
  const inDevices = useSettings((state) => state.open && state.of === "app" && sectionOf(state.section).id === "devices");
  // What it was opened over goes: so does the question.
  useEffect(() => {
    if (!inDevices && !useCentralMove.getState().move) shutCentral();
  }, [inDevices]);
  const go = () => {
    if (stage === "stuck") acts?.again();
    else if (stage === "done") shutCentral();
    else if (stage === "asked" && from && to?.standing === "on") acts?.begin(from.id, to, from.standing === "on");
  };
  return (
    <>
      <Dialog
        open={open && (from !== undefined || move !== null)}
        label="Change main computer"
        width={440}
        tall={440}
        head={stage === "asked" ? <DialogTitle>Change main computer</DialogTitle> : null}
        foot={
          <DialogFoot lined problem={null} notice={null} gone={stage === "going"}>
            {foot === "stuck" && (
              <Button small look="quiet" onClick={shutCentral}>
                Finish later
              </Button>
            )}
            <Button key={foot} data-first={(stage === "asked" ? to : stage !== "going") ? true : undefined} small look="main" disabled={foot === "asked" && to?.standing !== "on"} onClick={go}>
              {foot === "asked" ? "Make main computer" : foot === "stuck" ? "Try again" : "Done"}
            </Button>
          </DialogFoot>
        }
        onSubmit={go}
        onLeave={stage === "going" ? null : stage === "stuck" ? (escape) => escape && shutCentral() : shutCentral}
        unmarked={stage === "stuck"}
        asks={none}
        // CentralNote takes them, on the one it is now.
        goesOn={() => useCentralMove.getState().move?.state === "done" && settingsOpen()}
      >
        <StepStage of={stage} back={false}>
          {move ? <Moving from={from} to={to?.name ?? "the other one"} move={move} /> : from && <Asked from={from} to={to} machines={machines} onGo={go} />}
        </StepStage>
      </Dialog>
      {PRETENDS && open && !inDevices && <Looks />}
    </>
  );
}

/** All in one screen, the same whoever is picked. */
function Asked({ from, to, machines, onGo }: { from: MachineNow; to: MachineNow | undefined; machines: readonly MachineNow[]; onGo: () => void }) {
  const phone = usePhoneStatus()?.on;
  const here = useSaidHere();
  const starts = (from.standing === "on" ? from : machines.find(({ standing }) => standing === "on"))?.id;
  return (
    <Step line="It keeps your workspaces and connectors. Leave it on." onGo={onGo}>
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
        <Fact icon="pause">You can’t use the app while it moves, for up to a minute</Fact>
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

/** The three are as high as each other, with the foot or without it. */
function Moving({ from, to, move: { state, over, phone } }: { from: MachineNow | undefined; to: string; move: Move }) {
  const on = from?.standing === "on";
  const was = from?.name ?? "The other one";
  const all = useRef<HTMLDivElement>(null);
  // Each is another one (StepStage). The keys go to what is pressed in it, or stay in it.
  useEffect(() => {
    const at = all.current!;
    (state === "going" ? at : at.closest("[role=dialog]")?.querySelector<HTMLElement>("[data-first]"))?.focus({ preventScroll: true });
  }, [state]);
  const parts = on ? ["Pause your connectors", `Move them to ${to}`, "Tell your other devices"] : [`Give ${to} your workspaces`, "Tell your other devices"];
  const [words, line] =
    state === "stuck"
      ? ["Move not finished", `${was} stopped answering. Your connectors are paused until the move ends.`]
      : state === "going"
        ? [`Moving to ${to}`, "Keep the app open until it’s done"]
        : [`${to} is your main computer`, !on ? `Your connectors come back when ${was} is on again.` : phone ? "Scan this with your phone, which has a new address." : "Your connectors are there, signed in."];
  return (
    <div
      ref={all}
      role="group"
      aria-label={words}
      tabIndex={-1}
      data-first={state === "going" ? true : undefined}
      className={`flex flex-col items-center justify-center px-5 py-6 text-center outline-none ${state === "going" ? "min-h-97" : "min-h-[339px] in-data-phone:min-h-[331px]"}`}
    >
      {phone && state === "done" ? <QrCode text={phone} label="Code to scan with your phone" size={184} /> : <Drawing of={state === "stuck" ? "unplugged" : "central"} />}
      <h2 className="mt-4 text-name leading-7 font-strong text-pretty wrap-anywhere text-t1">{words}</h2>
      <p role={state === "stuck" ? "alert" : undefined} className="max-w-90 leading-5 text-pretty wrap-anywhere text-t2 select-text">
        {line}
      </p>
      {state === "going" && (
        <div className="mt-4 w-64 max-w-full text-left">
          <Doing steps={parts.map((name, at) => ({ name, state: at < over ? "done" : at === over ? "doing" : "todo", part: null }))} />
        </div>
      )}
    </div>
  );
}
