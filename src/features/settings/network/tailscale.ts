import { openUrl } from "../../../lib/host";
import { useLooks } from "../../../state/looks";

/** Where Tailscale is got, for any computer. */
export const DOWNLOAD = "https://tailscale.com/download";
/** How a device gets into one's Tailscale, a phone or a computer, as Tailscale tells it. */
const GUIDE = "https://tailscale.com/docs/features/access-control/device-management/how-to/set-up";

/** Its page, where it is got. What is under way there is seen here once it is. */
export function getTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.join();
  else void openUrl(DOWNLOAD);
}
/** The one that is added there shows up here by itself. */
export function openGuide(machine: boolean) {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.more(machine);
  void openUrl(GUIDE);
}
