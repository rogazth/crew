import type { AgentBrowserTab, AgentBrowserTabs } from "../protocol";

/**
 * The pages agents have open in their own browser, the one in the daemon
 * nobody sees, as each daemon announces them. Each page is tagged with the
 * machine it is on, where every action on it goes. Free of DOM, so it is
 * tested alone.
 */

export type AgentPage = AgentBrowserTab & { env: string };

export type AgentPagesStore = {
  /** Every page, most recently used first. The same array until something changes. */
  all(): readonly AgentPage[];
  /** One daemon's whole list, unless one numbered higher already came from it. */
  set(list: AgentBrowserTabs, env: string): void;
  /** The daemon went or came back: its pages count for nothing until it says again, whatever its next number. */
  forget(env: string): void;
  subscribe(cb: () => void): () => void;
};

export function createAgentPagesStore(): AgentPagesStore {
  const bySource = new Map<string, readonly AgentBrowserTab[]>();
  const newest = new Map<string, number>();
  let all: readonly AgentPage[] = [];
  const listeners = new Set<() => void>();

  const rebuild = () => {
    const next: AgentPage[] = [];
    for (const [env, tabs] of bySource) for (const tab of tabs) next.push({ ...tab, env });
    next.sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.tab.localeCompare(b.tab));
    all = next;
    for (const cb of listeners) cb();
  };

  return {
    all: () => all,
    set: (list, env) => {
      if (list.seq < (newest.get(env) ?? Number.NEGATIVE_INFINITY)) return;
      newest.set(env, list.seq);
      bySource.set(env, list.tabs);
      rebuild();
    },
    forget: (env) => {
      newest.delete(env);
      if (bySource.delete(env)) rebuild();
    },
    subscribe: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}

export const agentPages = createAgentPagesStore();

/** A session's pages and its subagents', grouped by who opened them: the session first, then by name. */
export type PageGroup = { sessionId: string | null; name: string; pages: AgentPage[] };

export function pagesOf(all: readonly AgentPage[], sessionIds: readonly string[]): PageGroup[] {
  const wanted = new Set(sessionIds);
  const groups = new Map<string, PageGroup>();
  for (const page of all) {
    if (!page.sessionId || !wanted.has(page.sessionId)) continue;
    const group = groups.get(page.sessionId) ?? { sessionId: page.sessionId, name: page.sessionName, pages: [] };
    group.pages.push(page);
    groups.set(page.sessionId, group);
  }
  const first = sessionIds[0];
  return [...groups.values()].sort((a, b) =>
    a.sessionId === first ? -1 : b.sessionId === first ? 1 : a.name.localeCompare(b.name) || (a.sessionId ?? "").localeCompare(b.sessionId ?? ""),
  );
}

/** "github.com", or what was given when it is no URL; a page still loading with no title reads as its host. */
export function pageLabel(page: Pick<AgentBrowserTab, "title" | "url">): string {
  const title = page.title.trim();
  if (title) return title;
  return pageHost(page.url) || "New page";
}

export function pageHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host || (parsed.protocol === "about:" ? "" : url);
  } catch {
    return url;
  }
}

/** "just now", "4 min ago", "2 h ago", "3 d ago". */
export function usedAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/**
 * Pages the person asked to see in their own browser, for a moment: the tab
 * that arrives for one opens in front. One the agent hands over opens behind.
 */
export type Handoffs = {
  expect(url: string, now?: number): void;
  /** Whether a tab arriving at `url` is one the person asked for; it is used up when it is. */
  take(url: string, now?: number): boolean;
};

export const HANDOFF_MS = 30_000;

export function createHandoffs(): Handoffs {
  let pending: { url: string; at: number }[] = [];
  const live = (now: number) => (pending = pending.filter((entry) => now - entry.at < HANDOFF_MS));
  return {
    expect: (url, now = Date.now()) => {
      live(now);
      pending.push({ url, at: now });
    },
    take: (url, now = Date.now()) => {
      live(now);
      // The same URL first; a page that redirected on its way still counts when it is the only one awaited.
      const at = pending.findIndex((entry) => entry.url === url);
      const index = at >= 0 ? at : pending.length === 1 ? 0 : -1;
      if (index < 0) return false;
      pending.splice(index, 1);
      return true;
    },
  };
}

export const handoffs = createHandoffs();
