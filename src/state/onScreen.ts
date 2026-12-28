import { useFrame } from "./frame";
import { matches, onMedia, TIGHT } from "../lib/media";
import { settingsOpen, useSettings } from "./settings";
import { subviewOf, useSubviews } from "./subviews";
import { activeTab, stripOf, useTabs } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** A chat, or a service, as one word. */
export const chatWord = (sessionId: string) => `chat:${sessionId}`;
export const serviceWord = (id: string) => `service:${id}`;

const rightShows = () => {
  const { panel, panelOver } = useFrame.getState();
  return matches(TIGHT) ? panelOver : panel;
};

/** The chats and the services whose own page is open in the window now, on either side. A service in the list is not: its card does not say why it failed. */
export function onScreenNow(): Set<string> {
  const { activeId } = useWorkspaces.getState();
  const words = new Set<string>();
  if (!activeId || settingsOpen()) return words;
  for (const side of rightShows() ? (["middle", "right"] as const) : (["middle"] as const)) {
    const tab = activeTab(stripOf(useTabs.getState(), activeId, side));
    if (tab.kind === "session") words.add(chatWord(tab.sessionId));
    if (tab.kind !== "place" || tab.place !== "services") continue;
    const { id } = subviewOf(useSubviews.getState(), activeId, "services");
    if (id) words.add(serviceWord(id));
  }
  return words;
}

/** Hears when that may have changed. */
export function onScreenChange(hear: () => void) {
  for (const store of [useTabs, useWorkspaces, useSubviews, useFrame, useSettings]) store.subscribe(hear);
  onMedia(TIGHT, hear);
}
