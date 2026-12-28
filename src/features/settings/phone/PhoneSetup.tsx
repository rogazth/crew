import type { ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { QrCode } from "../../../kit/QrCode";
import { Segmented } from "../../../kit/Segmented";
import type { PhoneKind } from "../../../lib/phones";
import { turnPhone } from "../../../state/phone";
import { phoneKind, type PhoneStep } from "../../../state/phoneAdding";
import { useCan } from "../../../state/machineCan";
import { machineName } from "../../../state/machines";
import { goInSettings } from "../../../state/settings";
import { Joined } from "../machines/Joined";
import { PhoneTile } from "../machines/MachineTile";
import { Step } from "../machines/Step";
import { Needed } from "./Needed";
import { Stage } from "./Stage";
import { useWhere } from "./where";

const STORES: Record<PhoneKind, string> = { ios: "https://apps.apple.com/app/tailscale/id1470499037", android: "https://play.google.com/store/apps/details?id=com.tailscale.ipn" };
const KINDS = [
  { id: "ios", label: "iPhone" },
  { id: "android", label: "Android" },
] as const;

type PhoneSetupProps = { step: PhoneStep; onGo: () => void };

/** What there is to do for a phone to get in, in steps that tick themselves as what they wait for is there. */
export function PhoneSetup({ step: { way, status, far, found }, onGo }: PhoneSetupProps) {
  const { door, phone } = way;
  const on = useWhere(door);
  const able = useCan("phone_status", door);
  const kind = way.kind ?? found?.kind ?? "ios";
  const { needs = null, problem = null, account = null, busy = false } = status ?? {};
  const words = `Setting up ${phone?.name ?? "your phone"}`;
  const art = <Joined middle={<PhoneTile size={60} />} but={phone?.id} live />;
  if (!able)
    return (
      <Step words={`Update ${machineName(door)} first`} line="Its version is from before phones." art={art} onGo={onGo}>
        <div className="flex justify-center">
          <Button onClick={() => goInSettings(door)}>Open {machineName(door)}</Button>
        </div>
      </Step>
    );
  const mending = needs && <Needed key={needs.kind} needs={needs} envId={door} on={on} busy={busy} />;
  const waits = needs || problem ? "now" : "doing";
  // Tailscale is there as the devices are chosen: it is a step only where another machine lets the phones in, and has none.
  const first = far === 0 && needs !== null;
  return (
    <Step words={words} art={art} onGo={onGo}>
      {problem && (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-r2 bg-box py-2 pr-2 pl-3">
          <p className="min-w-0 leading-5 wrap-anywhere text-bad select-text">{problem}</p>
          {!needs && (
            <Button small onClick={() => void turnPhone(door, true)}>
              Try again
            </Button>
          )}
        </div>
      )}
      <ol aria-label="Steps" className="flex min-w-0 flex-col">
        {first && (
          <Stage at={1} name="Tailscale" state="now">
            {mending}
          </Stage>
        )}
        <Stage at={first ? 2 : 1} name="HTTPS" state={far === 2 ? "done" : first ? "todo" : waits} fact="On">
          {far === 1 && mending}
        </Stage>
        <Stage at={first ? 3 : 2} name="Tailscale on your phone" state={found ? "done" : far === 2 ? "now" : "todo"} fact={found?.name} last>
          <Segmented label="Phone" options={KINDS} value={kind} onChange={phoneKind} />
          <div className="flex w-full items-center gap-5 pt-1 in-data-phone:flex-col in-data-phone:items-start in-data-phone:gap-4">
            <QrCode text={STORES[kind]} label="Code to get Tailscale on your phone" size={148} />
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <Todo>Scan the code with the camera and install Tailscale</Todo>
              <Todo>
                Sign in as <b className="font-medium wrap-anywhere text-t1 select-text">{account}</b>
              </Todo>
            </div>
          </div>
        </Stage>
      </ol>
    </Step>
  );
}

/** It can get in: how it is opened there. */
export function PhoneReady({ step: { way, status, found }, onGo }: PhoneSetupProps) {
  const address = status?.address;
  const kind = found?.kind ?? way.kind ?? "ios";
  if (!address) return null;
  return (
    <Step words={`Open it on ${found?.name ?? "your phone"}`} line="Scan the code with its camera" art={<QrCode text={address} label="Code to scan with your phone" size={184} />} onGo={onGo}>
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex max-w-full min-w-0 items-center gap-1 pl-7">
          <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
          <CopyButton text={address} label="Copy address" />
        </span>
        <Todo>{kind === "ios" ? "To keep it as an app, tap Share, then Add to Home Screen" : "To keep it as an app, open the browser’s menu, then tap Add to Home screen"}</Todo>
      </div>
    </Step>
  );
}

const Todo = ({ children }: { children: ReactNode }) => <p className="min-w-0 leading-5 text-pretty text-t2">{children}</p>;
