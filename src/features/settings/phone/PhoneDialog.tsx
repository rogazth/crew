import { useEffect, useRef, useState } from "react";
import { CopyButton } from "../../../kit/CopyButton";
import { Dialog } from "../../../kit/Dialog";
import { QrCode } from "../../../kit/QrCode";
import type { PhoneStatus } from "../../../lib/protocol";
import { turnPhoneOn, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings } from "../../../state/settings";
import { CodeToCome } from "./CodeToCome";
import { Https } from "./Https";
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
      head={null}
      foot={null}
      onLeave={() => goInSettings(null)}
      asks={none}
      // OnPhone takes them.
      goesOn={() => true}
    >
      {door !== null && <Moment key={door} door={door} status={status} off={off} />}
    </Dialog>
  );
}

/** As high in any of them. What was in the way stays, with its button at work, until it is known what comes after it: not HTTPS, which waits in the
 *  code's own place. */
function Moment({ door, status, off }: { door: string; status: PhoneStatus | undefined; off: string | null }) {
  const [held, setHeld] = useState<PhoneStatus | null>(null);
  const now = status && !status.ready && (status.needs || status.problem) ? status : null;
  if (now ? now !== held : status?.ready && held) setHeld(now);
  const way = now ?? (status?.ready || held?.needs?.kind === "https" ? null : held);
  const { needs = null, problem = null } = way ?? {};
  const https = needs?.kind === "https" ? needs : null;
  const address = status?.ready ? status.address : null;
  const busy = status?.busy === true;
  const which = off !== null ? "off" : needs ? `${needs.kind} ${needs.kind === "permission" ? needs.ask : ""}` : problem ? "failed" : "code";
  return (
    <div ref={useKeys(which)} className="flex min-h-96 in-data-phone:min-h-100 flex-col items-center justify-center px-5 py-5 in-data-phone:pb-8 text-center">
      {off !== null ? (
        <MainOff name={off} />
      ) : https ? (
        // The same place as with none, for its words to change in it.
        <CodeToCome waits="Waiting for HTTPS">
          <Https url={https.url} admin={https.admin || !https.url} envId={door} />
        </CodeToCome>
      ) : needs && needs.kind !== "https" ? (
        <Needed key={needs.kind} needs={needs} envId={door} busy={busy} problem={problem} />
      ) : problem ? (
        <Failed problem={problem} envId={door} busy={busy} />
      ) : address ? (
        <Code address={address} status={status} />
      ) : (
        <CodeToCome waits="Getting your code ready" />
      )}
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

function Code({ address, status }: { address: string; status: PhoneStatus | undefined }) {
  return (
    <>
      <QrCode text={address} label="Code to scan with your phone" size={208} />
      <span className="mt-3 flex min-h-8 max-w-full min-w-0 items-center gap-1 pl-8">
        <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
        <CopyButton text={address} label="Copy address" />
      </span>
      {status?.problem ? (
        <p role="alert" className="mt-2 line-clamp-2 min-h-10 leading-5 text-balance wrap-anywhere text-bad select-text">
          {status.problem}
        </p>
      ) : (
        <p className="mt-2 min-h-10 leading-5 text-pretty text-t2">
          Your phone needs Tailscale, signed in {status?.account ? "as" : "to"}
          <b className="block font-medium wrap-anywhere text-t1">{status?.account ?? "the same account"}</b>
        </p>
      )}
    </>
  );
}
