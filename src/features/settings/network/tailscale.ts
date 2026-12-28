import { openUrl } from "../../../lib/host";
import { useLooks } from "../../../state/looks";

/** Where Tailscale is got, for any computer. */
export const DOWNLOAD = "https://tailscale.com/download";
/** The devices of the person's Tailscale, where one more is added. */
const MACHINES = "https://login.tailscale.com/admin/machines";

/** Its page, where it is got. What is under way there is seen here once it is. */
export function getTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.join();
  else void openUrl(DOWNLOAD);
}
/** How one signs in on a computer, as Tailscale tells it. */
const SIGN_IN = "https://tailscale.com/docs/how-to/quickstart";
/** Until this computer's crewd can ask Tailscale for the page itself: once in, it is seen here. */
export function signInToTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.join();
  else void openUrl(SIGN_IN);
}
/** The one that is added there shows up here by itself. */
export function addInTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.more();
  void openUrl(MACHINES);
}
