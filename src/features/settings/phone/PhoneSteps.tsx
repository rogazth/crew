import { useState } from "react";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { PageHead } from "../../../kit/Page";
import { QrCode } from "../../../kit/QrCode";
import { Segmented } from "../../../kit/Segmented";
import type { PhoneNeed, PhoneStatus } from "../../../lib/protocol";
import { turnPhone, usePhone } from "../../../state/phone";
import { useMachinesSeen } from "../../../state/machineList";
import { useFoundPhone } from "../../../state/phoneFound";
import { Needed } from "./Needed";
import { PhoneArt } from "./PhoneArt";
import { Stage } from "./Stage";

type Kind = "ios" | "android";
const STORES: Record<Kind, string> = { ios: "https://apps.apple.com/app/tailscale/id1470499037", android: "https://play.google.com/store/apps/details?id=com.tailscale.ipn" };
const KINDS = [
  { id: "ios", label: "iPhone" },
  { id: "android", label: "Android" },
] as const;

/** What is in the way of the second step, and not of the first. */
const LATER: readonly PhoneNeed["kind"][] = ["https", "taken", "page"];

/** From nothing to the phone, in steps that tick themselves as what they wait for is there. */
export function PhoneSteps({ envId, status, on }: { envId: string; status: PhoneStatus; on: string }) {
  const { ready, busy, needs, problem, account, address } = status;
  const setting = usePhone((state) => state.setting === envId);
  const another = usePhone((state) => state.another);
  // How far the computer's side is, the phone's own side being the last two.
  const far = ready ? 2 : needs && LATER.includes(needs.kind) ? 1 : 0;
  const found = useFoundPhone(ready && !another);
  const [has, setHas] = useState(false);
  const [picked, setPicked] = useState<Kind | null>(null);
  const kind = picked ?? found?.kind ?? "ios";
  const machines = useMachinesSeen();
  const at = far < 2 ? far : has || found ? 3 : 2;
  const stateOf = (step: number) => (step < at ? "done" : step > at ? "todo" : step < 2 && !needs && !problem ? "doing" : "now");
  const leave = () => usePhone.setState({ setting: null, another: false });
  const mending = needs && <Needed key={needs.kind} needs={needs} envId={envId} on={on} busy={busy} />;
  return (
    <>
      <PageHead title="Phone">
        {another ? (
          <Button onClick={leave}>Cancel</Button>
        ) : (
          <Button
            onClick={() => {
              leave();
              void turnPhone(envId, false);
            }}
          >
            {setting ? "Cancel" : "Turn off"}
          </Button>
        )}
      </PageHead>
      {problem && (
        <div role="alert" className="mt-7 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-r3 bg-card py-2.5 pr-2.5 pl-3.5 shadow-lift">
          <p className="min-w-0 leading-5 wrap-anywhere text-bad select-text">{problem}</p>
          {!needs && <Button onClick={() => void turnPhone(envId, true)}>Try again</Button>}
        </div>
      )}
      <div className="flex items-start justify-between gap-6 pt-8">
      <ol aria-label="Steps" className="flex max-w-140 min-w-0 flex-1 flex-col">
        <Stage at={1} name="Tailscale" state={stateOf(0)} fact={account}>
          {far === 0 && mending}
        </Stage>
        <Stage at={2} name="HTTPS" state={stateOf(1)} fact="On">
          {far === 1 && mending}
        </Stage>
        <Stage at={3} name="Tailscale on your phone" state={stateOf(2)} fact={found?.name}>
          <Segmented label="Phone" options={KINDS} value={kind} onChange={setPicked} />
          <Scan text={STORES[kind]} label="Code to get Tailscale on your phone">
            <Todo>Scan the code with the camera and install Tailscale</Todo>
            <Todo>
              Sign in as <b className="font-medium wrap-anywhere text-t1 select-text">{account}</b>
            </Todo>
            <Button look="main" className="self-start" onClick={() => setHas(true)}>
              Continue
            </Button>
          </Scan>
        </Stage>
        <Stage at={4} name="Open it there" state={stateOf(3)} last>
          {address && (
            <Scan text={address} label="Code to scan with your phone">
              <Todo>
                Scan the code, or open
                <span className="-my-1 flex min-w-0 items-center gap-1">
                  <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
                  <CopyButton text={address} label="Copy address" />
                </span>
              </Todo>
              <Todo>{kind === "ios" ? "Tap Share, then Add to Home Screen" : "Open the browser’s menu, then tap Add to Home screen"}</Todo>
              <span className="flex gap-2">
                <Button look="main" onClick={leave}>
                  Done
                </Button>
                {has && !found && (
                  <Button look="quiet" onClick={() => setHas(false)}>
                    Back
                  </Button>
                )}
              </span>
            </Scan>
          )}
        </Stage>
      </ol>
      {/* Its lines are drawn once the phone could reach them. */}
      <span className="hidden flex-none pt-6 @min-[760px]:block">
        <PhoneArt machines={machines} apart={!ready} />
      </span>
      </div>
    </>
  );
}

/** What the camera reads, beside what is done with it. */
const Scan = ({ text, label, children }: { text: string; label: string; children: React.ReactNode }) => (
  <div className="flex w-full flex-col gap-x-5 gap-y-4 pt-1 @min-[480px]:flex-row @min-[480px]:items-center">
    <QrCode text={text} label={label} size={148} />
    <div className="flex min-w-0 flex-1 flex-col gap-3">{children}</div>
  </div>
);

const Todo = ({ children }: { children: React.ReactNode }) => <p className="min-w-0 leading-5 text-pretty text-t2">{children}</p>;
