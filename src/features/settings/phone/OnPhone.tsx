import { useEffect, useRef } from "react";
import { Button } from "../../../kit/Button";
import { useMedia } from "../../../kit/useMedia";
import { knows } from "../../../lib/client/registry";
import { PHONE as A_PHONE } from "../../../lib/media";
import { PRETENDS } from "../../../lib/pretend";
import { codeAsked, turnPhoneOn, usePhoneDoor, usePhoneStatus } from "../../../state/phone";
import { goInSettings, useSettings } from "../../../state/settings";
import { Banner } from "../machines/Banner";
import { useMainOff } from "./mainOff";

/** What is open inside Devices when it is this. */
export const PHONE = "phone";

/** The person's chats on their phone, offered the same way whatever it is: what is in the way of it is said where its code is. */
export function OnPhone() {
  const door = usePhoneDoor();
  const status = usePhoneStatus();
  const off = useMainOff();
  const button = useAfter();
  const here = useMedia(A_PHONE);
  // On the phone one has them already.
  if (here || (door !== null && !PRETENDS && !knows(door, "phone_on"))) return null;
  const show = () => {
    codeAsked();
    goInSettings(PHONE);
    // What went wrong the last time is tried again. If it is only off, being open turns it on.
    if (door !== null && off === null && status?.problem && !status.on) void turnPhoneOn(door);
  };
  return (
    <Banner title="Your chats on your phone" line="Scan a code and go on with them from anywhere">
      <Button ref={button} look="main" disabled={door === null || (!status && off === null)} onClick={show}>
        Show code
      </Button>
    </Banner>
  );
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
