import { useEffect, useRef } from "react";
import { Button } from "../../../kit/Button";
import { knows } from "../../../lib/client/registry";
import { ON_PHONE } from "../../../lib/phoneHost";
import { phoneTrouble } from "../../../lib/phones";
import { PRETENDS } from "../../../lib/pretend";
import type { PhoneStatus } from "../../../lib/protocol";
import { askCentral, useCentral, useCentralFree } from "../../../state/centralMove";
import { useMachinesSeen } from "../../../state/machineList";
import { turnPhone, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings, useSettings } from "../../../state/settings";
import { Banner } from "../machines/Banner";
import { fixOf } from "./fix";

/** What is open inside Devices when it is this. */
export const PHONE = "phone";

/** The person's chats on their phone, in the same place whatever it is: offered, on, or with something in the way. */
export function OnPhone({ still }: { still: boolean }) {
  const door = usePhoneDoor();
  const status = usePhoneStatus();
  const button = useAfter();
  const central = useCentral();
  const free = useCentralFree();
  const away = useMachinesSeen().find(({ id }) => id === central)?.standing === "off";
  if (door !== null && !PRETENDS && !knows(door, "phone_on")) return null;
  // On the phone it is there already.
  if (ON_PHONE && status && !status.on) return null;
  const { line, bad = false, does, go } = away ? { ...AWAY, ...(free && { does: "Change main computer", go: () => askCentral(null) }) } : door === null || !status ? UNKNOWN : saidOf(door, status);
  return (
    <Banner of="phone" title="Your chats on your phone" line={line} bad={bad} still={still}>
      <Button ref={button} look={status && !status.on && !away ? "main" : "raised"} busy={status?.on === true && !status.ready && status.busy} disabled={!go} onClick={go}>
        {does}
      </Button>
    </Banner>
  );
}

type Said = { line: string; bad?: boolean; does: string; go?: () => void };
const OFFER = "Scan a code and go on with them from anywhere";
/** As high as it will be, until it is known how it is. */
const UNKNOWN: Said = { line: OFFER, does: "Show code" };
const AWAY: Said = { line: "Your main computer is off, and your phone goes through it", bad: true, does: "Show code" };

function saidOf(door: string, status: PhoneStatus): Said {
  const open = () => goInSettings(PHONE);
  if (!status.on)
    return {
      line: OFFER,
      does: "Get code",
      go: () => {
        open();
        void turnPhone(door, true);
      },
    };
  const trouble = phoneTrouble(status);
  if (!trouble) return { line: status.ready ? "On, for any phone signed in to your Tailscale" : "Getting its address", does: "Show code", go: open };
  const fix = status.needs && fixOf(status.needs, door);
  // One that takes more words has them in the dialog, with its own button.
  return { line: trouble, bad: true, ...(fix?.plain ? fix : { does: "See why", go: open }) };
}

/** It has the keys once the dialog closes, whatever opened it. */
function useAfter() {
  const open = useSettings((state) => state.inside === PHONE);
  const at = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open) at.current?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);
  return at;
}
