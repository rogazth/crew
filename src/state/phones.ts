import { create } from "zustand";
import { remotesHost } from "../lib/host";
import { ON_PHONE } from "../lib/phoneHost";
import { phonesIn, SOME_PHONE, thisPhone, type Phone } from "../lib/phones";
import type { PhoneStatus } from "../lib/protocol";
import type { Tailnet } from "../lib/remotes";
import { NOBODY, useLooks } from "./looks";
import { useKeeper } from "./machineList";
import { usePhone } from "./phone";

/** The person's Tailscale as this computer last saw it. Null until it is looked at, and where a window can't. */
const useTailnet = create<{ net: Tailnet | null }>()(() => ({ net: null }));
export const noteTailnet = (net: Tailnet) => useTailnet.setState({ net });

const EVERY_MS = 10_000;
/** Keeps it current while it is on screen. The answer ends it. */
export function watchTailnet(): () => void {
  const look = () => void (document.visibilityState === "visible" && remotesHost()?.tailnet().then(noteTailnet, () => {}));
  look();
  const timer = setInterval(look, EVERY_MS);
  return () => clearInterval(timer);
}

/** Who lets phones in: the machine that keeps everything, or nobody while they are looked at another way. Null while it is not known. */
export function usePhoneDoor(): string | null {
  const looked = useLooks((state) => state.look !== "real");
  const keeper = useKeeper();
  return looked ? NOBODY : keeper;
}

const netNow = () => (useLooks.getState().seen ?? { tailnet: useTailnet.getState().net }).tailnet;
/** All that are in the person's Tailscale, let in or not. */
export const phonesThere = (): Phone[] => phonesIn(netNow()?.devices ?? []);
export function usePhonesThere(): Phone[] {
  const seen = useLooks((state) => state.seen);
  const own = useTailnet((state) => state.net);
  const net = seen ? seen.tailnet : own;
  return phonesIn(net?.devices ?? []);
}

const NONE: Phone[] = [];
const THIS = [thisPhone(ON_PHONE ? navigator.userAgent : "")];
const SOME = [SOME_PHONE];

/** The person's phones that open their chats: once one is let in, any that is in their Tailscale does. `known`: that is all of them. */
export function usePhones(): { phones: Phone[]; known: boolean; door: string | null; status: PhoneStatus | undefined } {
  const door = usePhoneDoor();
  const status = usePhone((state) => state.of[door ?? ""]);
  const adding = usePhone((state) => state.adding);
  const there = usePhonesThere();
  const looked = useLooks((state) => state.seen !== null);
  const asked = useTailnet((state) => state.net !== null) || looked || !remotesHost();
  const on = status?.on === true && !adding;
  return { door, status, known: status !== undefined && asked, phones: ON_PHONE && !looked ? THIS : !on || !asked ? NONE : there.length > 0 ? there : SOME };
}
