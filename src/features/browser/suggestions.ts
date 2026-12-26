import { sameUrlKey, type Suggestion } from "../../lib/browser/suggest";
import { siteName } from "../../lib/browser/url";
import { whereIs } from "../../state/browserControls";
import { usePages } from "../../state/browserPages";
import { browserTab, closeTab, openTab, stripOf, useTabs } from "../../state/tabs";

/** A place to go: a page that was gone to, or one of the tabs that are open (`tab`). */
export type Choice = Suggestion & { tab?: string };

export const rowId = (listId: string, at: number) => `${listId}-${at}`;

/** How many tabs it offers. */
const TABS = 2;

/** The workspace's other pages with those words in their name or their address. */
export function tabsWith(workspaceId: string, id: string, typed: string): Choice[] {
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const pages = usePages.getState();
  const strips = useTabs.getState();
  return (["middle", "right"] as const)
    .flatMap((side) => stripOf(strips, workspaceId, side).tabs)
    .flatMap((tab): Choice[] => {
      const page = tab.kind === "browser" && tab.pageId !== id ? pages[tab.pageId] : undefined;
      if (!page?.url || page.private || tab.kind !== "browser") return [];
      const said = `${page.title} ${page.url}`.toLowerCase();
      return words.every((word) => said.includes(word)) ? [{ url: page.url, title: page.title, label: page.title || siteName(page.url), tab: tab.pageId }] : [];
    })
    .slice(0, TABS);
}

/** The tabs first, and the visits that are not one of them. */
export function choicesOf(tabs: readonly Choice[], visits: readonly Suggestion[], most: number): Choice[] {
  const open = new Set(tabs.map(({ url }) => sameUrlKey(url)));
  return [...tabs, ...visits.filter(({ url }) => !open.has(sameUrlKey(url)))].slice(0, most);
}

/** Goes to an open tab. The one it was looked for from has nothing in it: it goes. */
export function goToOpen(workspaceId: string, tab: string, from: string) {
  const at = whereIs(from);
  openTab(workspaceId, browserTab(tab));
  if (at && !usePages.getState()[from]?.url) closeTab(workspaceId, at.side, browserTab(from).key);
}
