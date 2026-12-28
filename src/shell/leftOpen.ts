import { activeTab, stripOf, useTabs, type Tab } from "../state/tabs";
import { lastShown } from "../state/workspaces";

/** The open tab of each side, as this window left them. Known before crewd says which workspace is on screen. */
export function leftOpen(): Tab[] {
  const tabs = useTabs.getState();
  const last = lastShown();
  // Before the last one was kept, any of them may be it.
  const workspaces = last ? [last] : Object.keys(tabs.strips);
  const right = (id: string) => activeTab(stripOf(tabs, id, "right"));
  // That side's new tab is in the first load. The middle's is a new session's page.
  return workspaces.flatMap((id) => [activeTab(stripOf(tabs, id, "middle")), ...(right(id).kind === "new" ? [] : [right(id)])]);
}
