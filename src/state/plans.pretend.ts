import type { StoreApi } from "zustand";
import type { PlanUsage } from "../lib/protocol";
import { ACTED } from "./plans";
import { useProviderUse, watchProviderUse } from "./providerUse";

/** Acts out the plans with the very readings that Settings > Providers acts out, so that both always say the same. */
export function begin({ setState: set }: Pick<StoreApi<Record<string, readonly PlanUsage[]>>, "setState">) {
  const act = () => set({ [ACTED]: useProviderUse.getState()[ACTED]?.readings ?? [] });
  watchProviderUse();
  act();
  useProviderUse.subscribe((now, before) => now[ACTED] !== before[ACTED] && act());
}
