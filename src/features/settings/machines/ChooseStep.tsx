import type { ReactNode } from "react";
import { AppTile } from "../../../kit/AppRow";
import { Card } from "../../../kit/Card";
import { PickMark } from "../../../kit/Checkbox";
import { CopyButton } from "../../../kit/CopyButton";
import { Spinner } from "../../../kit/Signal";
import { systemOf } from "../../../lib/phones";
import { NEW_ONES, useAdding } from "../../../state/machineAdding";
import { usePhones, usePhonesThere } from "../../../state/phones";
import { useSettings } from "../../../state/settings";
import { Net } from "../network/Net";
import { TailscaleMark } from "../network/TailscaleMark";
import { MachineTile, PhoneTile } from "./MachineTile";
import { Step } from "./Step";
import { TileOf } from "./TileOf";

/** What puts Tailscale on a Linux machine, as Tailscale gives it. */
const INSTALL = "curl -fsSL https://tailscale.com/install.sh | sh";

const Middle = () => (
  <AppTile size={60}>
    <TailscaleMark />
  </AppTile>
);
const EMPTY = [0, 1, 2, 3].map((at) => <span key={at} className="block size-9 rounded-r2 border border-dashed border-edge bg-sheet" />);

type Choice = { key: string; name: string; line: string | null; off: boolean; tile: (size: number) => ReactNode };

/** Which one, of those that are in the person's Tailscale or one that is still to come; or what it takes to have a Tailscale. */
export function ChooseStep({ onGo }: { onGo: () => void }) {
  const { net, found, picked, computer } = useAdding();
  const there = usePhonesThere();
  const { door, status } = usePhones();
  // A workspace is put on a machine, and never on a phone.
  const machine = useSettings((state) => state.errand !== null);
  if (!net) return <Step words="Looking in your Tailscale network" art={<Net snug live middle={<Middle />} around={EMPTY} />} onGo={onGo} />;
  if (net.state === "missing") return <Without words="Your devices find each other over Tailscale" line="It is a private network of your own. Install it on this computer and on the ones you add." onGo={onGo} />;
  if (net.state === "stopped")
    return (
      <Without words={/signed out/.test(net.message ?? "") ? "Tailscale is signed out" : "Tailscale is off"} line="Turn it on and sign in, on this computer. Your devices show up here by themselves." onGo={onGo}>
        <Waits>Waiting for Tailscale</Waits>
      </Without>
    );
  if (net.state === "error")
    return (
      <Without words="Tailscale doesn’t answer" line={net.message} onGo={onGo}>
        <Waits>Trying again</Waits>
      </Without>
    );
  // Once one phone got in, any that is there did.
  const phones = machine || door === null || status?.on ? [] : there;
  const choices: Choice[] = [
    ...phones.map(({ id, name, kind }): Choice => ({ key: id, name, line: systemOf(kind), off: false, tile: (size) => <PhoneTile size={size} /> })),
    ...found.map(({ key, name, line, os, off }): Choice => ({ key, name, line, off: off !== null, tile: (size) => <TileOf os={os} off={off !== null} size={size} /> })),
  ].sort((a, b) => Number(a.off) - Number(b.off));
  if (computer || (machine && choices.length === 0))
    return (
      <Step
        words={computer ? "Get your computer into your network" : "No other machine in your network"}
        line={
          <>
            On a Linux computer, run this and sign in as <b className="font-medium text-t1">{net.account ?? "you did here"}</b>
          </>
        }
        art={<Net snug live middle={<Middle />} around={[<MachineTile key="this" local size={40} />, <span key="new" className="block size-10 rounded-r2 border border-dashed border-edge bg-sheet" />]} />}
        onGo={onGo}
      >
        <div className="flex items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5">
          <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{INSTALL}</code>
          <CopyButton text={INSTALL} />
        </div>
        <Waits>It shows up here by itself</Waits>
      </Step>
    );
  const lone = choices.length === 0;
  return (
    <Step
      words={machine ? "Which machine?" : lone ? "What do you want to add?" : "Which device?"}
      line={lone ? "Only this computer is in your Tailscale network" : null}
      art={<Net snug live={lone || choices.findIndex(({ key }) => key === picked)} middle={<Middle />} around={lone ? EMPTY : choices.map(({ key, tile }) => <span key={key}>{tile(40)}</span>)} />}
      onGo={onGo}
    >
      <div role="radiogroup" aria-label={machine ? "Machine" : "Device"} className="flex flex-col gap-4">
        {!lone && (
          <Card data-fade className="max-h-54 flex-none overflow-y-auto [scrollbar-width:none]">
            {choices.map((one) => (
              <One key={one.key} one={one} on={picked === one.key} />
            ))}
          </Card>
        )}
        {!machine && (
          <div className="flex flex-col gap-2">
            {!lone && <span className="text-label text-t3">Not in the list</span>}
            <div className="grid grid-cols-2 gap-3">
              {door !== null && <NotThere of={NEW_ONES.phone} name="Phone" tile={<PhoneTile />} on={picked === NEW_ONES.phone} />}
              <NotThere of={NEW_ONES.computer} name="Computer" tile={<MachineTile local />} on={picked === NEW_ONES.computer} />
            </div>
          </div>
        )}
      </div>
    </Step>
  );
}

const Without = ({ words, line, onGo, children }: { words: string; line: string | null; onGo: () => void; children?: ReactNode }) => (
  <Step words={words} line={line} art={<Net snug apart middle={<Middle />} around={EMPTY} />} onGo={onGo}>
    {children}
  </Step>
);

const Waits = ({ children }: { children: string }) => (
  <p role="status" className="mt-4 flex items-center justify-center gap-2 text-label text-t3">
    <Spinner />
    {children}
  </p>
);

const pick = (picked: string) => useAdding.setState({ picked });

const One = ({ one: { key, name, line, off, tile }, on }: { one: Choice; on: boolean }) => (
  <button
    type="button"
    role="radio"
    aria-checked={on}
    disabled={off}
    onClick={() => pick(key)}
    className="group/row flex h-13 w-full min-w-0 items-center gap-3 rounded-r2 px-2 text-left transition-colors duration-120 enabled:hover:bg-lit disabled:opacity-60"
  >
    {tile(32)}
    <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch pr-1 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-hover/row:shadow-none [.group\/row:hover+.group\/row>&]:shadow-none">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-t1">{name}</span>
        <span className="truncate text-label text-t3">{line}</span>
      </span>
      <PickMark only on={on} />
    </span>
  </button>
);

/** One that is not in the network yet: what it takes is said once it is chosen. */
const NotThere = ({ of, name, tile, on }: { of: string; name: string; tile: ReactNode; on: boolean }) => (
  <button type="button" role="radio" aria-checked={on} aria-label={`${name} not in the list`} onClick={() => pick(of)} className="flex h-14 min-w-0 items-center gap-2.5 rounded-r3 bg-card px-3 text-left shadow-lift transition-colors duration-120 hover:bg-lit">
    {tile}
    <span className="min-w-0 flex-1 truncate font-medium text-t1">{name}</span>
    <PickMark only on={on} />
  </button>
);
