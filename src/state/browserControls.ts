import { isDriven } from "./browserHolds";
import { useLive, usePages, savePage, setLive } from "./browserPages";
import { settingsOpen } from "./settings";
import { activeTab, browserTab, sideOf, stripOf, useTabs, type TabSide } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** What a loaded page can be told, from its bar, a key or a menu. */
export type PageControls = {
  navigate: (url: string) => void;
  back: () => void;
  forward: () => void;
  /** To an entry of its back and forward list. */
  goTo: (index: number) => void;
  reload: () => void;
  /** Past what is kept to load faster. */
  hardReload: () => void;
  stop: () => void;
  find: () => void;
  /** Looks for it in the page: from the start, or on to the one after or before. Nothing to look for ends it. */
  look: (text: string, next?: { forward: boolean }) => void;
  /** -1 smaller, 1 larger, 0 as it is. */
  zoom: (by: -1 | 0 | 1) => void;
  print: () => void;
  /** Its developer tools, in a window of their own: opens them, or closes them. */
  devtools: () => void;
  /** Gives it the keys. */
  focus: () => void;
  /** The person pressed inside it. */
  pressed: () => void;
};

const controls = new Map<string, PageControls>();
const fields = new Map<string, () => void>();

function hold<T>(map: Map<string, T>, id: string, held: T): () => void {
  map.set(id, held);
  return () => {
    if (map.get(id) === held) map.delete(id);
  };
}

/** A loaded page holds its controls while it is loaded. */
export const holdControls = (id: string, held: PageControls) => hold(controls, id, held);
/** A page's bar says how its address is gone to. */
export const holdField = (id: string, focus: () => void) => hold(fields, id, focus);

/** None while an agent has the page: it takes nothing from the person until they take it (browserHolds.ts). */
export const controlsOf = (id: string): PageControls | undefined => (isDriven(id) ? undefined : controls.get(id));
export const focusField = (id: string) => isDriven(id) || fields.get(id)?.();

/** Sends a page to an address. One that is not loaded loads there. */
export function goTo(id: string, url: string) {
  if (isDriven(id)) return;
  const page = controls.get(id);
  if (page) return page.navigate(url);
  setLive(id, { going: url, error: null });
  // Its tab can outlive what was kept of it.
  if (!usePages.getState()[id]) usePages.setState({ [id]: { url: "", title: "" } });
  savePage(id, { url, title: "", icons: [] });
}

/** The page open on the side the person used last, if it is one. Under Settings none is. */
export function pageInUse(): string | null {
  if (settingsOpen()) return null;
  const tab = activeTab(stripOf(useTabs.getState(), useWorkspaces.getState().activeId));
  return tab.kind === "browser" ? tab.pageId : null;
}

/** Where a page is, for what is done with its address. */
export const addressOf = (id: string): string => useLive.getState()[id]?.url ?? usePages.getState()[id]?.url ?? "";

/** The workspace whose tab it is, and the side it is on. */
export function whereIs(id: string): { workspaceId: string; side: TabSide } | null {
  const { key } = browserTab(id);
  for (const [workspaceId, sides] of Object.entries(useTabs.getState().strips)) {
    const side = sideOf(sides, key);
    if (side) return { workspaceId, side };
  }
  return null;
}

/** The address a tab says: where it is going, where it could not get to, or where it is. */
export const useAddress = (id: string): string => {
  const live = useLive((state) => state[id]?.going ?? state[id]?.error?.url ?? state[id]?.url);
  const saved = usePages((pages) => pages[id]?.url ?? "");
  return live ?? saved;
};
