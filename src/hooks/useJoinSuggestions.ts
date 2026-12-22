import { useEffect, useState } from "react";
import { onWorkspacesChanged } from "../lib/client/registry";
import type { CentralJoinPair } from "../lib/protocol";
import { reloader } from "../lib/reloader";
import { dismissJoin, joinSuggestions } from "../lib/sharedWorkspaces";

/** The workspaces that look like the same one on two machines, asked again as the list changes; `dismiss` is for good. */
export function useJoinSuggestions(): { pairs: CentralJoinPair[]; dismiss: (pair: CentralJoinPair) => void } {
  const [pairs, setPairs] = useState<CentralJoinPair[]>([]);
  useEffect(() => {
    // With Central off there is nothing to suggest: it is the one that joins them.
    const { load, stop } = reloader(joinSuggestions, { loaded: setPairs, failed: () => setPairs([]) });
    load();
    const off = onWorkspacesChanged(load);
    return () => {
      stop();
      off();
    };
  }, []);
  const dismiss = (pair: CentralJoinPair) => {
    setPairs((all) => all.filter((one) => one.from !== pair.from || one.into !== pair.into));
    dismissJoin(pair).catch(() => {});
  };
  return { pairs, dismiss };
}
