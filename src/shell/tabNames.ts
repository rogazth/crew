import { useShallow } from "zustand/react/shallow";
import { fileNames } from "../lib/fileNames";
import { cleanTitle } from "../lib/terminalText";
import { usePages, type SavedPage } from "../state/browserPages";
import { useSessions } from "../state/sessions";
import type { Tab } from "../state/tabs";
import { useTerminalTabs } from "../state/terminalTabs";
import { PLACE } from "./places";

const NAMES: Partial<Record<Tab["kind"], string>> = { files: "Files", history: "History", "new-bot": "New bot", profile: "Profile", search: "Search" };

/** What each tab says, each kind from the store that knows it: a strip is drawn again only when one of its own changes. */
export function useTabNames(tabs: readonly Tab[]): string[] {
  const chats = useSessions(useShallow((state) => tabs.map((tab) => (tab.kind === "session" ? (state.rows[tab.sessionId]?.name ?? "Session") : ""))));
  const pages = usePages(useShallow((state) => tabs.map((tab) => (tab.kind === "browser" ? pageName(state[tab.pageId]) : ""))));
  const terminals = useTerminalTabs(useShallow((state) => tabs.map((tab) => (tab.kind === "terminal" ? state.titles[tab.terminalId] || "Terminal" : ""))));
  const files = fileNames(tabs.map((tab) => (tab.kind === "file" ? tab.path : "")));
  return tabs.map((tab, at) => files[at] || chats[at] || pages[at] || terminals[at] || (tab.kind === "place" ? PLACE[tab.place].name : (NAMES[tab.kind] ?? "New tab")));
}

/** A page's title, or its site's until it says one. */
function pageName(page: SavedPage | undefined): string {
  const title = page && cleanTitle(page.title);
  if (title) return title;
  const at = page?.url && URL.canParse(page.url) ? new URL(page.url) : null;
  const file = at?.protocol === "file:" ? decodeURIComponent(at.pathname.split("/").at(-1)!) : "";
  return at?.host || file || (page?.private ? "Private page" : "Browser");
}
