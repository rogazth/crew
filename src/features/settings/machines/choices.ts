import type { Found } from "../../../lib/addingMachine";
import type { Phone } from "../../../lib/phones";
import { useAdding } from "../../../state/machineAdding";
import { usePhones, usePhonesThere } from "../../../state/phones";
import { useSettings } from "../../../state/settings";

/** Those in the person's Tailscale that can be added. `machine`: only a computer is wanted, for a workspace. `none`: it was looked at, and there is none. */
export function useChoices(): { found: Found[]; phones: Phone[]; machine: boolean; none: boolean } {
  const { net, found, first } = useAdding();
  const there = usePhonesThere();
  const { door, status } = usePhones();
  const machine = useSettings((state) => state.errand !== null);
  // Once one phone got in, any that was there did.
  const phones = machine || door === null ? [] : status?.on ? there.filter(({ id }) => first && !first.includes(id)) : there;
  return { found, phones, machine, none: net?.state === "running" && found.length + phones.length === 0 };
}
