import { agentRuns, searchNames } from "./agentMentions";
import { siteHost } from "./siteIcons";
import type { Tab } from "./types";

/**
 * A tab of the user's browser as `@` names it: by its title, and by its id, the one `list_tabs` gives the agent
 * (the strip's tab id is the page's id). Its URL is for its favicon. Only the user's own pages: an incognito
 * one is nobody's to hand over, and a file shown as a page is named as the file.
 */
export type TabMention = { name: string; id: string; url: string };

/** Longer titles are cut: the name stays in the draft as typed, and a whole page title is a sentence. */
const NAME_MAX = 40;

/** Whether a `crew:` id names a tab of the user's browser. */
export const isTabRef = (id: string) => id.startsWith("browser:") && !id.startsWith("browser:file:");

function titleOf(tab: { title: string; url: string }): string {
  const title = tab.title.replace(/\s+/g, " ").trim() || siteHost(tab.url) || "New tab";
  return title.length > NAME_MAX ? `${title.slice(0, NAME_MAX - 1).trimEnd()}…` : title;
}

/**
 * The strip's pages that `@` can name, in its order. A title another page has already is numbered, as a second
 * window of the same name is: the menu shows each one's site beside it.
 */
export function tabMentions(tabs: readonly Tab[]): TabMention[] {
  const taken = new Set<string>();
  return tabs.flatMap((tab) => {
    if (tab.kind !== "browser" || tab.incognito || tab.file || !isTabRef(tab.id)) return [];
    const title = titleOf(tab);
    let name = title;
    for (let n = 2; taken.has(name); n += 1) name = `${title} (${n})`;
    taken.add(name);
    return [{ id: tab.id, url: tab.url, name }];
  });
}

/** The tabs that match what is typed after an `@`, each tab once (a name it had before is not offered again). */
export function searchTabs(query: string, tabs: readonly TabMention[], limit: number): TabMention[] {
  const seen = new Set<string>();
  const unique = tabs.filter((tab) => !seen.has(tab.id) && seen.add(tab.id));
  return searchNames(query, unique, limit);
}

/** The tabs a draft names, in order, each once; a name an agent or a worktree has too stays theirs. */
export function mentionedTabs(text: string, tabs: readonly TabMention[], others: readonly { name: string }[] = []): TabMention[] {
  const seen = new Set<string>();
  const all = [...others.map((other) => ({ name: other.name, tab: null })), ...tabs.map((tab) => ({ name: tab.name, tab }))];
  return agentRuns(text, all)
    .flatMap((run) => (run.agent.tab ? [run.agent.tab] : []))
    .filter((tab) => !seen.has(tab.id) && seen.add(tab.id));
}

/**
 * The names `@` knows the tabs by: each open tab's as it is now, then the ones it had before while the tab is
 * still open, so a page that changed its title after it was picked still goes as a link. `before` is the last
 * list this returned.
 */
export function rememberTabs(now: readonly TabMention[], before: readonly TabMention[]): TabMention[] {
  const open = new Set(now.map((tab) => tab.id));
  const names = new Set(now.map((tab) => tab.name));
  const kept = before.filter((tab) => open.has(tab.id) && !names.has(tab.name) && names.add(tab.name));
  const next = [...now, ...kept];
  // The same list keeps its identity, so what reads it does not run again.
  return next.length === before.length && next.every((tab, at) => sameTab(tab, before[at]!)) ? (before as TabMention[]) : next;
}

const sameTab = (a: TabMention, b: TabMention) => a.id === b.id && a.name === b.name && a.url === b.url;
