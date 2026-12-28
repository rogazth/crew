import type { PhoneStatus } from "./protocol";
import type { TailscaleDevice } from "./remotes";

type PhoneKind = "ios" | "android";
/** A phone of the person's. */
export type Phone = { id: string; name: string; kind: PhoneKind; on: boolean };

export const thisPhone = (agent: string): Phone => ({ id: "phone:this", name: "This phone", kind: /android/i.test(agent) ? "android" : "ios", on: true });

/** How it is, in a line. */
export const phoneLine = ({ kind, on }: Phone): string => `${on ? "On" : "Off"}, ${kind === "ios" ? "iOS" : "Android"}`;

/** Those in the person's Tailscale. */
export function phonesIn(devices: readonly TailscaleDevice[]): Phone[] {
  return devices.flatMap(({ os, host, ip, online }) => (/^(ios|android)$/i.test(os) ? [{ id: `phone:${ip}`, name: host, kind: os.toLowerCase() as PhoneKind, on: online }] : []));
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
