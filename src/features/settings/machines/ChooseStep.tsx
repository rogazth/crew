import type { ReactNode } from "react";
import { Card } from "../../../kit/Card";
import { PickMark } from "../../../kit/Checkbox";
import { Spinner } from "../../../kit/Signal";
import { systemOf } from "../../../lib/phones";
import { useAdding } from "../../../state/machineAdding";
import { Drawing, type DrawingName } from "../drawings/Drawing";
import { openGuide } from "../network/tailscale";
import { useChoices } from "./choices";
import { PhoneTile } from "./MachineTile";
import { Step } from "./Step";
import { TileOf } from "./TileOf";

type Choice = { key: string; name: string; line: string | null; off: boolean; tile: ReactNode };

/** Which one, of those that are in the person's Tailscale; or what it takes for one to be there. */
export function ChooseStep({ onGo }: { onGo: () => void }) {
  const { net, picked } = useAdding();
  const { found, phones, machine, none } = useChoices();
  if (!net)
    return (
      <div className="flex h-60 items-center justify-center">
        <Waits>Looking in your Tailscale network</Waits>
      </div>
    );
  if (net.state === "missing") return <Without words="Your devices find each other over Tailscale" line="It is a private network of your own. Install it on this computer and on the ones you add." onGo={onGo} />;
  if (net.state === "stopped")
    return <Without words={/signed out/.test(net.message ?? "") ? "Tailscale is signed out" : "Tailscale is off"} line="Turn it on and sign in, on this computer. Your devices show up here by themselves." waits="Waiting for Tailscale" onGo={onGo} />;
  if (net.state === "error") return <Without words="Tailscale doesn’t answer" line={net.message} waits="Trying again" onGo={onGo} />;
  if (none)
    return (
      <Without
        of="devices"
        words={`No new ${machine ? "machines" : "devices"} in your Tailscale network`}
        line={
          <>
            Install Tailscale on {machine ? "another computer" : "your phone or another computer"} and sign in as <b className="font-medium text-t1">{net.account ?? "you did here"}</b>
          </>
        }
        waits="It shows up here by itself"
        onGo={onGo}
      />
    );
  const choices: Choice[] = [
    ...phones.map(({ id, name, kind }): Choice => ({ key: id, name, line: systemOf(kind), off: false, tile: <PhoneTile size={32} /> })),
    ...found.map(({ key, name, line, os, off }): Choice => ({ key, name, line, off: off !== null, tile: <TileOf os={os} off={off !== null} size={32} /> })),
  ].sort((a, b) => Number(a.off) - Number(b.off));
  return (
    <Step onGo={onGo}>
      <Card role="radiogroup" aria-label={machine ? "Machine" : "Device"} data-fade className="max-h-80 flex-none overflow-y-auto [scrollbar-width:none]">
        {choices.map((one) => (
          <One key={one.key} one={one} on={picked === one.key} />
        ))}
      </Card>
      <p className="mt-3 text-label text-t3">
        Don’t see it?{" "}
        <button type="button" onClick={() => openGuide(machine)} className="rounded-r1 text-t2 underline decoration-[var(--faint)] underline-offset-2 hover:text-t1 in-data-phone:py-3">
          Add it to Tailscale first
        </button>
      </p>
    </Step>
  );
}

type WithoutProps = { of?: DrawingName; words: string; line: ReactNode; /** What is waited for meanwhile. */ waits?: string; onGo: () => void };

/** There is nothing to choose from: why, and what is waited for. */
const Without = ({ of = "unplugged", words, line, waits, onGo }: WithoutProps) => (
  <Step words={words} line={line} art={<Drawing of={of} />} onGo={onGo}>
    {waits && <Waits>{waits}</Waits>}
  </Step>
);

const Waits = ({ children }: { children: string }) => (
  <p role="status" className="flex items-center justify-center gap-2 text-label text-t3">
    <Spinner />
    {children}
  </p>
);

const One = ({ one: { key, name, line, off, tile }, on }: { one: Choice; on: boolean }) => (
  <button
    type="button"
    role="radio"
    aria-checked={on}
    disabled={off}
    onClick={() => useAdding.setState({ picked: key })}
    className="group/row flex h-13 w-full min-w-0 items-center gap-3 rounded-r2 px-2 text-left transition-colors duration-120 enabled:hover:bg-lit disabled:opacity-60"
  >
    {tile}
    <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch pr-1 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-hover/row:shadow-none [.group\/row:hover+.group\/row>&]:shadow-none">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-t1">{name}</span>
        <span className="truncate text-label text-t3">{line}</span>
      </span>
      <PickMark only on={on} />
    </span>
  </button>
);
