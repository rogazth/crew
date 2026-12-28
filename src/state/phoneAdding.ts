import { create } from "zustand";
import type { Phone, PhoneKind } from "../lib/phones";
import type { PhoneNeed, PhoneStatus } from "../lib/protocol";
import { useLooks } from "./looks";
import { turnPhone, usePhone } from "./phone";
import { phonesThere, usePhonesThere } from "./phones";

type Way = {
  door: string;
  /** The one that was chosen, of those in Tailscale. */
  phone: Phone | null;
  /** Those that were there as it began: any other is the one that is waited for. */
  before: readonly string[];
  /** The person says Tailscale is on it. */
  has: boolean;
  kind: PhoneKind | null;
  /** Phones got in already: leaving this shuts nothing. */
  was: boolean;
};

/** A phone on its way in. */
export const usePhoneWay = create<{ way: Way | null }>()(() => ({ way: null }));
const change = (to: Partial<Way>) => usePhoneWay.setState(({ way }) => ({ way: way && { ...way, ...to } }));
export const phoneHas = (has: boolean) => change({ has });
export const phoneKind = (kind: PhoneKind) => change({ kind });

/** Begins it, with the one that was chosen or with one that is still to come. */
export function startPhone(door: string, phone: Phone | null) {
  const was = usePhone.getState().of[door]?.on ?? false;
  usePhoneWay.setState({ way: { door, phone, before: phonesThere().map(({ id }) => id), has: false, kind: phone?.kind ?? null, was } });
  usePhone.setState({ adding: !was });
  if (!was) void turnPhone(door, true);
  if (!phone) useLooks.getState().acts?.phone();
}

/** What is in the way of the second step, and not of the first. */
const LATER: readonly PhoneNeed["kind"][] = ["https", "taken", "page"];
/** How far the computer's side is: Tailscale, HTTPS, or all of it. */
const farOf = (status: PhoneStatus | undefined) => (status?.ready ? 2 : status?.needs && LATER.includes(status.needs.kind) ? 1 : 0);

const foundOf = ({ phone, before }: Way, there: readonly Phone[]) => phone ?? there.find(({ id }) => !before.includes(id)) ?? null;
const atEnd = (way: Way, status: PhoneStatus | undefined, there: readonly Phone[]) => farOf(status) === 2 && (way.has || foundOf(way, there) !== null);

/** Out of it, or back to choose. Until it could be opened there, whoever leaves wanted none, and what was turned on for it is turned off. */
export function leavePhone() {
  const { way } = usePhoneWay.getState();
  if (!way) return;
  const done = atEnd(way, usePhone.getState().of[way.door], phonesThere());
  usePhoneWay.setState({ way: null });
  usePhone.setState({ adding: false });
  if (!done && !way.was) void turnPhone(way.door, false);
}

export type PhoneStep = { way: Way; status: PhoneStatus | undefined; far: 0 | 1 | 2; found: Phone | null; done: boolean };
export function usePhoneStep(): PhoneStep | null {
  const way = usePhoneWay((state) => state.way);
  const status = usePhone((state) => state.of[way?.door ?? ""]);
  const there = usePhonesThere();
  return way && { way, status, far: farOf(status), found: foundOf(way, there), done: atEnd(way, status, there) };
}
