import { useEffect, useRef, useState } from "react";
import { Dialog } from "../../../kit/Dialog";
import type { PhoneStatus } from "../../../lib/protocol";
import { turnPhoneOn, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings } from "../../../state/settings";
import { Https } from "./Https";
import { Failed, MainOff, Needed } from "./InTheWay";
import { useMainOff } from "./mainOff";
import { PhoneCode } from "./PhoneCode";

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
      tall={340}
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

/** What was in the way stays, with its button at work, until it is known what comes after it: not HTTPS, which waits in the
 *  code's own place. */
function Moment({ door, status, off }: { door: string; status: PhoneStatus | undefined; off: string | null }) {
  const [held, setHeld] = useState<PhoneStatus | null>(null);
  const now = status && !status.ready && (status.needs || status.problem) ? status : null;
  if (now ? now !== held : status?.ready && held) setHeld(now);
  const way = now ?? (status?.ready || held?.needs?.kind === "https" ? null : held);
  const { needs = null, problem = null } = way ?? {};
  const https = needs?.kind === "https" ? needs : null;
  const busy = status?.busy === true;
  const which = off !== null ? "off" : needs ? `${needs.kind} ${needs.kind === "permission" ? needs.ask : ""}` : problem ? "failed" : "code";
  return (
    <div ref={useKeys(which)} className="flex flex-col items-center p-5 text-center">
      {off !== null ? (
        <MainOff name={off} />
      ) : https ? (
        // The same one as with none: only what it says is other.
        <PhoneCode status={status} waits="Waiting for HTTPS">
          <Https url={https.url} envId={door} />
        </PhoneCode>
      ) : needs && needs.kind !== "https" ? (
        <Needed key={needs.kind} needs={needs} envId={door} busy={busy} problem={problem} />
      ) : problem ? (
        <Failed problem={problem} envId={door} busy={busy} />
      ) : (
        <PhoneCode status={status} waits="Getting your code ready" />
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
