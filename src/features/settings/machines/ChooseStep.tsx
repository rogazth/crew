import type { ReactNode } from "react";
import { AppTile } from "../../../kit/AppRow";
import { Card } from "../../../kit/Card";
import { PickMark } from "../../../kit/Checkbox";
import { CopyButton } from "../../../kit/CopyButton";
import { Spinner } from "../../../kit/Signal";
import type { Found } from "../../../lib/addingMachine";
import { useAdding } from "../../../state/machineAdding";
import { Net } from "../network/Net";
import { TailscaleMark } from "../network/TailscaleMark";
import { MachineTile } from "./MachineTile";
import { Step } from "./Step";

/** What puts Tailscale on a Linux machine, as Tailscale gives it. */
const INSTALL = "curl -fsSL https://tailscale.com/install.sh | sh";

/** A machine that is not a laptop's kind is a server's. */
export const TileOf = ({ os, off = false, size }: { os: string; off?: boolean; size?: number }) => <MachineTile local={/mac|windows/i.test(os)} off={off} {...(size && { size })} />;

const Middle = () => (
  <AppTile size={60}>
    <TailscaleMark />
  </AppTile>
);
const NOBODY = [0, 1, 2, 3].map((at) => <span key={at} className="block size-9 rounded-r2 border border-dashed border-edge bg-sheet" />);

/** Which one, of those that are in the person's Tailscale; or what it takes to have some there. */
export function ChooseStep({ onGo }: { onGo: () => void }) {
  const { net, found, picked } = useAdding();
  if (!net) return <Step words="Looking in your Tailscale network" art={<Net snug live middle={<Middle />} around={NOBODY} />} onGo={onGo} />;
  if (net.state === "missing") return <Without words="Your machines find each other over Tailscale" line="It is a private network of your own. Install it on this computer and on the ones you add." onGo={onGo} />;
  if (net.state === "stopped")
    return (
      <Without words={/signed out/.test(net.message ?? "") ? "Tailscale is signed out" : "Tailscale is off"} line="Turn it on and sign in, on this computer. Your machines show up here by themselves." onGo={onGo}>
        <Waits>Waiting for Tailscale</Waits>
      </Without>
    );
  if (net.state === "error")
    return (
      <Without words="Tailscale doesn’t answer" line={net.message} onGo={onGo}>
        <Waits>Trying again</Waits>
      </Without>
    );
  if (found.length === 0)
    return (
      <Step
        words="No other machine in your network"
        line={
          <>
            Run this on the one you want to add, and sign in as <b className="font-medium text-t1">{net.account ?? "you did here"}</b>
          </>
        }
        art={<Net snug live middle={<Middle />} around={NOBODY} />}
        onGo={onGo}
      >
        <div className="flex items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5">
          <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{INSTALL}</code>
          <CopyButton text={INSTALL} />
        </div>
        <Waits>It shows up here by itself</Waits>
      </Step>
    );
  return (
    <Step
      words="Which machine?"
      art={<Net snug live={found.findIndex(({ key }) => key === picked)} middle={<Middle />} around={found.map(({ key, os, off }) => <TileOf key={key} os={os} off={off !== null} size={40} />)} />}
      onGo={onGo}
    >
      <Card role="radiogroup" aria-label="In your network" data-fade className="max-h-54 overflow-y-auto [scrollbar-width:none]">
        {found.map((one) => (
          <One key={one.key} one={one} on={picked === one.key} />
        ))}
      </Card>
    </Step>
  );
}

const Without = ({ words, line, onGo, children }: { words: string; line: string | null; onGo: () => void; children?: ReactNode }) => (
  <Step words={words} line={line} art={<Net snug apart middle={<Middle />} around={NOBODY} />} onGo={onGo}>
    {children}
  </Step>
);

const Waits = ({ children }: { children: string }) => (
  <p role="status" className="mt-4 flex items-center justify-center gap-2 text-label text-t3">
    <Spinner />
    {children}
  </p>
);

const One = ({ one: { key, name, line, os, off }, on }: { one: Found; on: boolean }) => (
  <button
    type="button"
    role="radio"
    aria-checked={on}
    disabled={off !== null}
    onClick={() => useAdding.setState({ picked: key })}
    className="group/row flex h-13 w-full min-w-0 items-center gap-3 rounded-r2 px-2 text-left transition-colors duration-120 enabled:hover:bg-lit disabled:opacity-60"
  >
    <TileOf os={os} off={off !== null} />
    <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch pr-1 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-hover/row:shadow-none [.group\/row:hover+.group\/row>&]:shadow-none">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-t1">{name}</span>
        <span className="truncate text-label text-t3">{line}</span>
      </span>
      <PickMark only on={on} />
    </span>
  </button>
);
