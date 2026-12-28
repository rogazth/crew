import type { PhoneNeed } from "../../../lib/protocol";
import { allowPhone, connectPhone, openForPhone } from "../../../state/phone";
import { DOWNLOAD } from "../../../state/tailscaleSetup";

type Fix = { does: string; /** It is of Tailscale, and shows its mark. */ marked?: boolean; go: () => unknown; /** It is done in a page that opens. */ outside: boolean; /** What is awaited of the person once it is pressed. */ waits?: string };

/** What is in the way of the person's phones, `on` the machine that serves them, and what is pressed for it. `then`: what the button does not say. No
 *  fix: it is done elsewhere, and there is nothing to press here. HTTPS has a place of its own: Https.tsx. */
export function wayOf(needs: Exclude<PhoneNeed, { kind: "https" }>, envId: string, on: string): { words: string; then?: string; fix: Fix | null } {
  switch (needs.kind) {
    case "install":
      return { words: `Tailscale isn’t installed on ${on}`, fix: { does: "Install Tailscale", marked: true, go: () => openForPhone(envId, DOWNLOAD), outside: true, waits: "Waiting for Tailscale" } };
    case "start":
      return { words: "Tailscale isn’t running.", then: `Open it on ${on}.`, fix: null };
    case "signIn": {
      const { url } = needs;
      return { words: `Tailscale is signed out on ${on}`, fix: { does: "Sign in to Tailscale", marked: true, go: () => (url ? openForPhone(envId, url) : connectPhone(envId)), outside: true, waits: "Waiting for you to sign in" } };
    }
    case "connect":
      return { words: `Tailscale is turned off on ${on}`, fix: { does: "Turn it on", go: () => connectPhone(envId), outside: false } };
    case "permission":
      return needs.ask === "terminal"
        ? { words: "Only an administrator can change Tailscale.", then: `Run this once, on ${on}:`, fix: null }
        : { words: `Only an administrator can change Tailscale on ${on}`, fix: { does: `Let ${needs.user} change it too`, go: () => allowPhone(envId), outside: false, ...(needs.ask === "dialog" && { waits: "Enter your password to change it" }) } };
    case "taken":
      return { words: `The address your phone needs is taken by ${needs.by}.`, then: `Remove it in Tailscale, on ${on}.`, fix: null };
    case "page":
      return { words: `The page your phone opens isn’t running on ${on}`, fix: null };
  }
}
