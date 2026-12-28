import { useEffect, useRef, useState } from "react";
import { CopyButton } from "../../../kit/CopyButton";
import { Dialog, DialogTitle } from "../../../kit/Dialog";
import { QrCode } from "../../../kit/QrCode";
import { Spinner } from "../../../kit/Signal";
import type { PhoneStatus } from "../../../lib/protocol";
import { turnPhoneOn, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings } from "../../../state/settings";
import { Failed, MainOff, Needed } from "./InTheWay";
import { useMainOff } from "./mainOff";

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };

/** How the person's chats are opened on their phone: what its camera reads, or the one thing in the way of it. While it is open, phones are let in. */
export function PhoneDialog({ open }: { open: boolean }) {
  const door = usePhoneDoor();
  const status = usePhoneStatus();
  const off = useMainOff();
  const idle = open && off === null && status !== undefined && !status.on && !status.busy && !status.problem;
  useEffect(() => {
    if (idle && door !== null) void turnPhoneOn(door);
  }, [idle, door]);
  return (
    <Dialog
      open={open && door !== null}
      label="On your phone"
      width={440}
      tall={396}
      head={<DialogTitle>On your phone</DialogTitle>}
      foot={null}
      onLeave={() => goInSettings(null)}
      asks={none}
      // OnPhone takes them.
      goesOn={() => true}
    >
      {door !== null && <Moment door={door} status={status} off={off} />}
    </Dialog>
  );
}

/** As high in any of them. What was in the way stays, with its button at work, until it is known what comes after it. */
function Moment({ door, status, off }: { door: string; status: PhoneStatus | undefined; off: string | null }) {
  const [held, setHeld] = useState<PhoneStatus | null>(null);
  const now = status && !status.ready && (status.needs || status.problem) ? status : null;
  if (now ? now !== held : status?.ready && held) setHeld(now);
  const way = now ?? (status?.ready ? null : held);
  const { needs = null, problem = null } = way ?? {};
  const busy = status?.busy === true;
  const which = off !== null ? "off" : needs ? `${needs.kind} ${needs.kind === "permission" ? needs.ask : ""}` : problem ? "failed" : "code";
  return (
    <div ref={useKeys(which)} className="flex min-h-86 in-data-phone:min-h-90 flex-col items-center justify-center px-5 pt-2 pb-5 text-center">
      {off !== null ? <MainOff name={off} /> : needs ? <Needed key={needs.kind} needs={needs} envId={door} busy={busy} problem={problem} /> : problem ? <Failed problem={problem} envId={door} busy={busy} /> : <Code status={status} />}
    </div>
  );
}

/** As one takes the place of another, the keys go to what is pressed in it, or to the way out. */
function useKeys(which: string) {
  const all = useRef<HTMLDivElement>(null);
  const was = useRef(which);
  useEffect(() => {
    if (was.current === which) return;
    was.current = which;
    const to = all.current?.querySelector<HTMLElement>("[data-first]") ?? all.current?.closest("[role=dialog]")?.querySelector<HTMLElement>("[data-leaves]");
    to?.focus({ preventScroll: true });
  }, [which]);
  return all;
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
      {address && status?.problem ? (
        <p role="alert" className="mt-2 line-clamp-2 min-h-10 leading-5 text-balance wrap-anywhere text-bad select-text">
          {status.problem}
        </p>
      ) : (
        <p className={`mt-2 min-h-10 leading-5 text-pretty text-t2 ${address ? "" : "invisible"}`}>
          Your phone needs Tailscale, signed in {status?.account ? "as" : "to"}
          <b className="block font-medium wrap-anywhere text-t1">{status?.account ?? "the same account"}</b>
        </p>
      )}
    </>
  );
}
