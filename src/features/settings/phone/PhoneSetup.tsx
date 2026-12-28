import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { QrCode } from "../../../kit/QrCode";
import { Spinner } from "../../../kit/Signal";
import { useCan } from "../../../state/machineCan";
import { machineName } from "../../../state/machines";
import { turnPhone } from "../../../state/phone";
import type { PhoneStep } from "../../../state/phoneAdding";
import { goInSettings } from "../../../state/settings";
import { Step } from "../machines/Step";
import { Needed } from "./Needed";
import { useWhere } from "./where";

type PhoneSetupProps = { step: PhoneStep; onGo: () => void };

/** What is in the way of a phone getting in, one thing at a time. With nothing in it, it is over in a moment. */
export function PhoneSetup({ step: { door, status }, onGo }: PhoneSetupProps) {
  const on = useWhere(door);
  const able = useCan("phone_status", door);
  const { needs = null, problem = null, busy = false } = status ?? {};
  if (!able)
    return (
      <Step line="Its version is from before phones." onGo={onGo}>
        <Button onClick={() => goInSettings(door)}>Open {machineName(door)}</Button>
      </Step>
    );
  return (
    <Step onGo={onGo}>
      <div className="flex flex-col items-start gap-3">
        {problem && (
          <p role="alert" className="leading-5 wrap-anywhere text-bad select-text">
            {problem}
          </p>
        )}
        {needs ? (
          <Needed key={needs.kind} needs={needs} envId={door} on={on} busy={busy} />
        ) : problem ? (
          <Button onClick={() => void turnPhone(door, true)}>Try again</Button>
        ) : (
          <p role="status" className="flex h-8 items-center gap-2.5 text-t2">
            <Spinner />
            Getting its private address
          </p>
        )}
      </div>
    </Step>
  );
}

/** It can get in: how it is opened there. */
export function PhoneReady({ step: { phone, status }, onGo }: PhoneSetupProps) {
  const address = status?.address;
  if (!address) return null;
  return (
    <Step words={`Open it on ${phone.name}`} line="Scan the code with its camera" art={<QrCode text={address} label="Code to scan with your phone" size={184} />} onGo={onGo}>
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex max-w-full min-w-0 items-center gap-1 pl-7">
          <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
          <CopyButton text={address} label="Copy address" />
        </span>
        <p className="leading-5 text-pretty text-t2">{phone.kind === "android" ? "To keep it as an app, open the browser’s menu, then tap Add to Home screen" : "To keep it as an app, tap Share, then Add to Home Screen"}</p>
      </div>
    </Step>
  );
}
