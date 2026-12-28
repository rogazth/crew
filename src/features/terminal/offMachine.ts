import { useSyncExternalStore } from "react";
import { linkOf, LOCAL, subscribeLinks } from "../../lib/client/registry";
import { isOff } from "../../lib/envText";
import { machineName } from "../../state/machines";
import { useTerminals } from "../../state/terminals";

/** Why a terminal's machine can't be reached, in a line; null while it can. */
export function useOffMachine(id: string): string | null {
  const envId = useTerminals((state) => state.kept[id]?.envId ?? LOCAL);
  return useSyncExternalStore(subscribeLinks, () => {
    const link = linkOf(envId);
    if (!link || !isOff(link)) return null;
    return link.mismatch ? `${machineName(envId)} can’t be reached` : `${machineName(envId)} is off`;
  });
}
