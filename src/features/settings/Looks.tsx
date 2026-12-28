import { Select } from "../../kit/Select";
import { useLooks, type Look } from "../../state/looks";

// eslint-disable-next-line no-restricted-syntax -- asked for by the person: the one control that says it, and only while the window is developed.
const NAME = "Preview";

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

/** To see Devices in the ways that can't be brought about at will. Only while the window is developed: to take it out, this file and
 *  where it is used go, and state/looks.ts with them. `inside`: in a dialog, at its end, and not in the window's corner. */
export function Looks({ inside = false }: { inside?: boolean }) {
  const look = useLooks((state) => state.look);
  const acts = useLooks((state) => state.acts);
  if (!acts) return null;
  return (
    <div className={`flex items-center gap-2 text-label text-t3 ${inside ? "border-t border-line px-5 py-2" : "fixed right-6 bottom-5 z-20 rounded-r3 bg-card py-1.5 pr-1.5 pl-3 shadow-float in-data-phone:right-4 in-data-phone:bottom-[calc(16px+env(safe-area-inset-bottom))]"}`}>
      {NAME}
      <Select label={NAME} options={LOOKS} value={look} className="w-60" onChange={acts.show} />
    </div>
  );
}
