import { useEffect, useRef } from "react";
import { AskFirst } from "../../../kit/AskFirst";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { Dialog, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { QrCode } from "../../../kit/QrCode";
import { Spinner } from "../../../kit/Signal";
import { ON_PHONE } from "../../../lib/phoneHost";
import type { PhoneStatus } from "../../../lib/protocol";
import { turnPhone, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings } from "../../../state/settings";
import { Drawing } from "../drawings/Drawing";
import { Needed } from "./Needed";
import { useWhere } from "./where";

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };
const leave = () => goInSettings(null);

/** How the person's chats are opened on their phone: what its camera reads, or the one thing in the way of it. */
export function PhoneDialog({ open }: { open: boolean }) {
  const door = usePhoneDoor();
  const status = usePhoneStatus();
  const on = status?.on === true;
  const ready = on && status.ready;
  useLeavesOff(open, on, !status?.problem);
  return (
    <Dialog
      open={open && door !== null}
      label="On your phone"
      width={440}
      tall={480}
      head={<DialogTitle>On your phone</DialogTitle>}
      foot={
        <DialogFoot
          lined
          problem={ready ? status.problem : null}
          notice={null}
          // Seen on the phone, it would be gone from under the hand.
          start={
            on &&
            !ON_PHONE && (
              <AskFirst icon={null} label="Turn off" named question="Turn off on all your phones?" fact="They can’t open your chats until you turn it on again. What your agents are doing goes on." yes="Turn off" problem={status.problem ?? undefined} onYes={() => turnPhone(door!, false)} />
            )
          }
        >
          {ready ? (
            <Button data-first autoFocus small look="main" onClick={leave}>
              Done
            </Button>
          ) : (
            // As high as with its button, which comes with the code.
            <span className="h-7 in-data-phone:h-10" />
          )}
        </DialogFoot>
      }
      onSubmit={leave}
      onLeave={leave}
      asks={none}
      // OnPhone takes them.
      goesOn={() => true}
    >
      {door !== null && (
        // As high in any of its moments.
        <div className="flex min-h-83 flex-col items-center px-5 pt-4 pb-5 text-center">{status?.needs || (status?.problem && !ready) ? <InTheWay door={door} status={status} /> : <Code status={status} />}</div>
      )}
    </Dialog>
  );
}

/** Turned off, from here or from anywhere, there is nothing to see in it. What went wrong is still read. */
function useLeavesOff(open: boolean, on: boolean, well: boolean) {
  const was = useRef(false);
  useEffect(() => {
    if (open && was.current && !on && well) leave();
    was.current = open && on;
  }, [open, on, well]);
}

function Code({ status }: { status: PhoneStatus | undefined }) {
  const address = status?.ready ? status.address : null;
  return (
    <>
      {address ? (
        <QrCode text={address} label="Code to scan with your phone" size={208} />
      ) : (
        <span className="grid size-52 flex-none place-items-center rounded-r2 bg-box">
          <Spinner />
        </span>
      )}
      {address ? (
        <span className="mt-3 flex min-h-8 max-w-full min-w-0 items-center gap-1 pl-8">
          <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
          <CopyButton text={address} label="Copy address" />
        </span>
      ) : (
        <span role="status" className="mt-3 flex min-h-8 items-center text-t3">
          Getting its address
        </span>
      )}
      <p className={`mt-2 leading-5 text-pretty text-t2 ${address ? "" : "invisible"}`}>
        Your phone needs Tailscale, signed in {status?.account ? "as" : "to"}
        <b className="block font-medium wrap-anywhere text-t1">{status?.account ?? "the same account"}</b>
      </p>
    </>
  );
}

function InTheWay({ door, status: { needs, busy, problem } }: { door: string; status: PhoneStatus }) {
  const where = useWhere(door);
  return (
    <>
      <Drawing of="unplugged" />
      <div className="mt-5 flex w-full max-w-84 flex-col items-center gap-3">
        {needs ? (
          <Needed key={needs.kind} needs={needs} envId={door} on={where} busy={busy} />
        ) : (
          <>
            <p role="alert" className="leading-5 wrap-anywhere text-bad select-text">
              {problem}
            </p>
            <Button look="main" onClick={() => void turnPhone(door, true)}>
              Try again
            </Button>
          </>
        )}
      </div>
    </>
  );
}
