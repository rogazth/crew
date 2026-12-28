import { useEffect, useRef } from "react";
import { Button } from "../../../kit/Button";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { ON_PHONE } from "../../../lib/phoneHost";
import { phoneTrouble } from "../../../lib/phones";
import type { PhoneStatus } from "../../../lib/protocol";
import { turnPhone, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings, useSettings } from "../../../state/settings";
import { Banner } from "../machines/Banner";

/** What is open inside Devices when it is this. */
export const PHONE = "phone";

/** The person's chats on their phone: offered until it is wanted, and from then on a line that opens the same. */
export function OnPhone({ still }: { still: boolean }) {
  const door = usePhoneDoor();
  const status = usePhoneStatus();
  if (door === null || !status) return null;
  if (status.on) return <Kept status={status} />;
  // On the phone it is there already.
  return ON_PHONE ? null : <Offer door={door} still={still} />;
}

/** It has the keys once the dialog closes, whichever of the two it was opened from: turned on or off in it, that one is gone. */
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

function Offer({ door, still }: { door: string; still: boolean }) {
  const button = useAfter();
  return (
    <Banner of="phone" title="Your chats on your phone" still={still}>
      <Button
        ref={button}
        onClick={() => {
          goInSettings(PHONE);
          void turnPhone(door, true);
        }}
      >
        Get code
      </Button>
    </Banner>
  );
}

function Kept({ status }: { status: PhoneStatus }) {
  const button = useAfter();
  const trouble = phoneTrouble(status);
  return (
    <button ref={button} type="button" aria-label="On your phone" className="flex h-11 w-full flex-none items-center gap-2.5 rounded-r3 bg-card pr-4 pl-4 text-left shadow-lift transition-colors duration-120 hover:bg-hover" onClick={() => goInSettings(PHONE)}>
      <Icon name="phone" size={16} className="flex-none text-t3" />
      <span className="flex-none font-medium text-t1">On your phone</span>
      <span className="min-w-0 flex-1 truncate text-right text-label text-bad">{trouble}</span>
      {status.busy && !trouble ? <Spinner /> : <Icon name="chevron-right" size={14} className="flex-none text-faint" />}
    </button>
  );
}
