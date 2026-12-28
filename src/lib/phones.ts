import type { PhoneStatus } from "./protocol";
import type { TailscaleDevice } from "./remotes";

export type PhoneKind = "ios" | "android";
/** A phone of the person's, as their Tailscale has it. With no `kind` it is only known that there is one. */
export type Phone = { id: string; name: string; kind: PhoneKind | null; ip: string | null; on: boolean };

const PREFIX = "phone:";
export const isPhoneId = (id: string): boolean => id.startsWith(PREFIX);

/** The one there is when it can't be told which. */
export const SOME_PHONE: Phone = { id: PREFIX, name: "Phone", kind: null, ip: null, on: true };
export const thisPhone = (agent: string): Phone => ({ ...SOME_PHONE, id: `${PREFIX}this`, name: "This phone", kind: /android/i.test(agent) ? "android" : "ios" });

export const systemOf = (kind: PhoneKind | null): string | null => (kind === "ios" ? "iOS" : kind === "android" ? "Android" : null);

export function phonesIn(devices: readonly TailscaleDevice[]): Phone[] {
  return devices.flatMap(({ os, host, ip, online }) => (/^(ios|android)$/i.test(os) ? [{ id: `${PREFIX}${ip}`, name: host, kind: os.toLowerCase() as PhoneKind, ip, on: online }] : []));
}

/** Why no phone gets in, in a line, once they could. */
export function phoneTrouble({ on, ready, busy, needs, problem }: PhoneStatus): string | null {
  if (!on || ready || (busy && !needs)) return null;
  switch (needs?.kind) {
    case "install":
      return "Tailscale isn’t installed";
    case "signIn":
      return "Signed out of Tailscale";
    case "start":
    case "connect":
      return "Tailscale is off";
    case "https":
      return "HTTPS is off";
    default:
      return needs || problem ? "Can’t connect" : null;
  }
}

/** What taking one out does. They all come in by one door, which is what shuts. */
export function removalOf(phones: readonly Phone[], { name }: Pick<Phone, "name">): { question: string; fact: string } {
  if (phones.length < 2) return { question: `Remove ${name}?`, fact: "It can’t open your chats until you add it again. What your agents are doing goes on." };
  const names = phones.map((one) => one.name);
  return { question: "Remove all your phones?", fact: `They can only be removed together: ${names.slice(0, -1).join(", ")} and ${names.at(-1)} can’t open your chats until you add one again.` };
}
