import type { PhoneNeed } from "../../../lib/protocol";
import { allowPhone, connectPhone, openForPhone } from "../../../state/phone";
import { DOWNLOAD } from "../network/tailscale";

/** Where an admin turns HTTPS on, when the machine can't say the page of its own. */
const CONSOLE = "https://login.tailscale.com/admin/dns";

type Fix = { does: string; go: () => void; /** What it does is clear with no more words than its own. */ plain: boolean };

/** What is pressed for something in the way of the person's phones. Null: it is done elsewhere, with nothing to press here. */
export function fixOf(needs: PhoneNeed, envId: string): Fix | null {
  switch (needs.kind) {
    case "install":
      return { does: "Get Tailscale", go: () => openForPhone(envId, DOWNLOAD), plain: true };
    case "signIn": {
      const { url } = needs;
      return { does: "Sign in", go: () => (url ? openForPhone(envId, url) : void connectPhone(envId)), plain: true };
    }
    case "connect":
      return { does: "Turn it on", go: () => void connectPhone(envId), plain: true };
    case "https": {
      const { url } = needs;
      return url ? { does: "Turn on HTTPS", go: () => openForPhone(envId, url), plain: true } : { does: "Open DNS in Tailscale", go: () => openForPhone(envId, CONSOLE), plain: false };
    }
    case "permission":
      return needs.ask === "terminal" ? null : { does: `Let ${needs.user} change it too`, go: () => allowPhone(envId), plain: false };
    default:
      return null;
  }
}
