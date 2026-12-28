import { useLooks, type Look } from "../../state/looks";
import { LookCorner } from "./LookCorner";

const LOOKS: { value: Look; label: string; head?: string }[] = [
  { value: "real", label: "Real" },
  { value: "three", label: "Three computers", head: "Devices" },
  { value: "ready", label: "Three computers and a phone" },
  { value: "phones", label: "Three computers, two phones" },
  { value: "alone", label: "Only this computer" },
  { value: "centralOff", label: "Central is off" },
  { value: "unfinished", label: "Move not finished" },
  { value: "looking", label: "Looking for devices", head: "Tailscale" },
  { value: "missing", label: "Tailscale not installed" },
  { value: "signedOut", label: "Signed out of Tailscale" },
  { value: "https", label: "HTTPS is off" },
];

/** To see Devices in the ways that can't be brought about at will. Only while the window is developed: to take it out, this file and where it is used
 *  go, and state/looks.ts with them. */
export function Looks() {
  const look = useLooks((state) => state.look);
  const acts = useLooks((state) => state.acts);
  return acts && <LookCorner options={LOOKS} value={look} className="w-60" onChange={acts.show} />;
}
