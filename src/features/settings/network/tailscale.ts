import { openUrl } from "../../../lib/host";
import { useLooks } from "../../../state/looks";

/** The devices of the person's Tailscale, where one more is added. */
const MACHINES = "https://login.tailscale.com/admin/machines";

/** The one that is added there shows up here by itself. */
export function addInTailscale() {
  const { seen, acts } = useLooks.getState();
  if (seen) acts?.more();
  void openUrl(MACHINES);
}
