import { dropStack } from "./browserHistory";
import { useLive, usePages } from "./browserPages";
import { useTabs } from "./tabs";

/** Lets go of the pages that no tab holds and none can bring back. */
function sweep() {
  const held = new Set(
    Object.values(useTabs.getState().strips).flatMap(({ middle, right, reopen = [] }) =>
      [...middle.tabs, ...right.tabs, ...reopen.map(({ tab }) => tab)].flatMap((tab) => (tab.kind === "browser" ? tab.pageId : [])),
    ),
  );
  const without = <T>(state: Record<string, T>) => (Object.keys(state).every((id) => held.has(id)) ? state : Object.fromEntries(Object.entries(state).filter(([id]) => held.has(id))));
  for (const id of Object.keys(usePages.getState())) if (!held.has(id)) void dropStack(id);
  usePages.setState(without, true);
  useLive.setState(without, true);
}

export function startSweep() {
  useTabs.subscribe((now, before) => {
    if (now.strips !== before.strips) sweep();
  });
  sweep();
}
