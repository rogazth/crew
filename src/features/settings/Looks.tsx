import { useLooks, type Look } from "../../state/looks";
import { goInSettings, useSettings } from "../../state/settings";
import { codeAsked } from "../../state/phone";
import { LookCorner } from "../../kit/LookCorner";
import { PRETENDS } from "../../lib/pretend";
import { PHONE } from "./phone/OnPhone";
import * as drawings from "./drawings/rendered/DrawingsLook.pretend";

const LOOKS: { value: Look; label: string; head?: string }[] = [
  { value: "real", label: "Real" },
  { value: "three", label: "Three machines", head: "Devices" },
  { value: "alone", label: "Only this machine" },
  { value: "centralOff", label: "Main machine is off" },
  { value: "moving", label: "Moving" },
  { value: "moveFails", label: "Move stops halfway" },
  { value: "unfinished", label: "Move not finished" },
  { value: "looking", label: "Looking for devices", head: "Tailscale" },
  { value: "missing", label: "Tailscale not installed" },
  { value: "installFails", label: "Tailscale install fails" },
  { value: "signedOut", label: "Signed out of Tailscale" },
  { value: "https", label: "HTTPS is off", head: "Phone" },
  { value: "httpsAdmin", label: "Someone else’s Tailscale" },
  { value: "permission", label: "Linux asks for your password" },
];

/** They are of the phone's dialog, so they open it, as «Show code» does. */
const IN_PHONE: readonly Look[] = ["https", "httpsAdmin", "permission"];

/** To see Devices in the ways that can't be brought about at will. Only while the window is developed: to take it out, this file and where it is used
 *  go, and state/looks.ts with them. */
export function Looks() {
  const look = useLooks((state) => state.look);
  const acts = useLooks((state) => state.acts);
  const show = (next: Look) => {
    acts?.show(next);
    if (IN_PHONE.includes(next)) {
      codeAsked();
      goInSettings(PHONE);
    } else if (useSettings.getState().inside === PHONE) goInSettings(null);
  };
  return (
    acts && (
      <LookCorner options={LOOKS} value={look} className="w-60" onChange={show}>
        {PRETENDS && <drawings.DrawingsLook />}
      </LookCorner>
    )
  );
}
