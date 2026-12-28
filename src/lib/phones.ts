import type { PhoneStatus } from "./protocol";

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
