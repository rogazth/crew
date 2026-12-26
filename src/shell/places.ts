import type { IconName } from "../kit/Icon";
import type { Place } from "../state/tabs";

/** What each place is called, and its icon. */
export const PLACE: Record<Place, { name: string; icon: IconName }> = {
  library: { name: "Library", icon: "library" },
  routines: { name: "Routines", icon: "routines" },
  services: { name: "Services", icon: "services" },
};
