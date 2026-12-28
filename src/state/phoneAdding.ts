import { create } from "zustand";
import type { Phone } from "../lib/phones";
import type { PhoneStatus } from "../lib/protocol";
import { turnPhone, usePhone } from "./phone";

type Way = {
  door: string;
  /** The one that was chosen, of those in Tailscale. */
  phone: Phone;
  /** Phones got in already: leaving this shuts nothing. */
  was: boolean;
};

/** A phone on its way in. */
const usePhoneWay = create<{ way: Way | null }>()(() => ({ way: null }));

export function startPhone(door: string, phone: Phone) {
  const was = usePhone.getState().of[door]?.on ?? false;
  usePhoneWay.setState({ way: { door, phone, was } });
  usePhone.setState({ adding: !was });
  if (!was) void turnPhone(door, true);
}

/** Out of it, or back to choose. Until it could be opened there, whoever leaves wanted none, and what was turned on for it is turned off. */
export function leavePhone() {
  const { way } = usePhoneWay.getState();
  if (!way) return;
  usePhoneWay.setState({ way: null });
  usePhone.setState({ adding: false });
  if (!way.was && !usePhone.getState().of[way.door]?.ready) void turnPhone(way.door, false);
}

export type PhoneStep = { door: string; phone: Phone; status: PhoneStatus | undefined; /** It can be opened there. */ done: boolean };
export function usePhoneStep(): PhoneStep | null {
  const way = usePhoneWay((state) => state.way);
  const status = usePhone((state) => state.of[way?.door ?? ""]);
  return way && { door: way.door, phone: way.phone, status, done: status?.ready === true };
}
