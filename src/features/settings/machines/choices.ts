import type { Found } from "../../../lib/addingMachine";
import { useAdding } from "../../../state/machineAdding";

/** Those in the person's Tailscale that can be added. `none`: it was looked at, and there is none. */
export function useChoices(): { found: Found[]; none: boolean } {
  const { net, found } = useAdding();
  return { found, none: net?.state === "running" && found.length === 0 };
}
