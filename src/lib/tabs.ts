import { fileView } from "./browser/files";
import { filePathOf } from "./browser/url";
import { STUB_KINDS } from "./types";
import type { Session, SignInRun, StubKind, Tab } from "./types";

export const sessionTabId = (sessionId: string) => `session:${sessionId}`;
export const fileTabId = (path: string) => `file:${path}`;
export const stubTabId = (stub: StubKind) => `stub:${stub}`;
/** One tab per run: a command opened again in the same worktree comes back to it. */
export const processTabId = (processId: string, worktree: string | null) => `process:${processId}@${worktree ?? ""}`;
/** Unlike the other kinds, a page has no natural key: two tabs can show the same URL. */
export const browserTabId = () => `browser:${crypto.randomUUID()}`;

/** A `file:` URL becomes that file's preview tab: no page ever loads `file:` itself. */
export function newBrowserTab(url = "", incognito = false): Tab {
  const path = filePathOf(url);
  if (path) return newFileBrowserTab(path, path);
  return { id: browserTabId(), kind: "browser", url, title: "", ...(incognito && { incognito: true as const }) };
}

/** One page tab per file: opening it again comes back to it. */
export const fileBrowserTabId = (path: string) => `browser:file:${path}`;

export function newFileBrowserTab(path: string, relative: string): Tab {
  const title = relative.split("/").pop() || relative;
  return { id: fileBrowserTabId(path), kind: "browser", url: "", title, file: { path, relative } };
}

/** Marks the machine at the end of a tab's id: the same file on two machines is two tabs. */
const MACHINE = "#";

/**
 * `tab` on another machine. What it is called by its content (a file, a shell)
 * says the machine too, so its pane is asked for there; `kept` keeps the id of
 * a tab that was already open on that machine.
 */
export function onMachine(tab: Tab, envId: string, kept = false): Tab {
  if (tab.kind === "session") return tab;
  const shared = tab.kind === "file" || tab.kind === "stub" || (tab.kind === "browser" && tab.file !== undefined);
  const id = shared && !kept && !tab.id.endsWith(`${MACHINE}${envId}`) ? `${tab.id}${MACHINE}${envId}` : tab.id;
  return { ...tab, id, machine: envId };
}

/** The file a tab shows, in the editor or in a page. */
export function tabFile(tab: Tab | null): { path: string; relative: string } | null {
  if (tab?.kind === "file") return { path: tab.path, relative: tab.relative };
  if (tab?.kind === "browser" && tab.file) return tab.file;
  return null;
}

export const isIncognitoTab = (tab: Tab) => tab.kind === "browser" && tab.incognito === true;

export type BlankTab = Extract<Tab, { kind: "blank" }>;

export const isBlankTab = (tab: Tab | null | undefined): tab is BlankTab => tab?.kind === "blank";

/** Each ⌘T a new one, in the worktree on screen. */
export function newBlankTab(worktree: string | null): BlankTab {
  return { id: `blank:${crypto.randomUUID()}`, kind: "blank", worktree };
}

/**
 * What a strip writes to disk: everything but its incognito tabs, which end
 * with the app like a private window does, its sign-in terminals and its blank
 * tabs. Left on one of those, it comes back on the tab used before it.
 */
export function persistedTabs(state: TabState): Omit<TabState, "closed"> {
  const { activeId, recent, collapsed } = state;
  // A command typed for someone runs once: a tab saved with it would run it again on the next launch.
  const tabs = state.tabs
    .filter((tab) => !isIncognitoTab(tab) && !isSignInTab(tab) && !isBlankTab(tab))
    .map((tab) => {
      if (tab.kind !== "stub" || tab.input === undefined) return tab;
      return Object.fromEntries(Object.entries(tab).filter(([key]) => key !== "input")) as Tab;
    });
  const kept = new Set(tabs.map((tab) => tab.id));
  return {
    tabs,
    // None on screen is kept as none: after a crash the saved page must not come back as the active one.
    activeId: activeId === null || kept.has(activeId) ? activeId : (recent?.find((id) => kept.has(id)) ?? null),
    ...(recent && { recent: recent.filter((id) => kept.has(id)) }),
    ...(collapsed && { collapsed }),
  };
}

/** A terminal tab's typed command was written: drop it, so nothing can type it again. Same state back when there is none. */
export function clearTerminalInput(state: TabState, id: string): TabState {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const tab = state.tabs[index];
  if (!tab || tab.kind !== "stub" || tab.input === undefined) return state;
  const tabs = state.tabs.slice();
  tabs[index] = Object.fromEntries(Object.entries(tab).filter(([key]) => key !== "input")) as Tab;
  return { ...state, tabs };
}

/** Each call a new shell, in the worktree it was asked from. */
export function newTerminalTab(worktree: string | null, input?: string): Tab {
  const tab: Tab = { id: `stub:terminal:${crypto.randomUUID()}`, kind: "stub", stub: "terminal", title: "Terminal", worktree };
  return input ? { ...tab, input } : tab;
}

/** A shell to put a machine right with, which opens there whatever the workspace lacks. */
export function newMachineTab(input?: string): Tab {
  return { ...newTerminalTab(null, input), anywhere: true } as Tab;
}

/** A terminal that runs a login for a session or a provider server, in the worktree it was asked from. */
export function newSignInTab(
  worktree: string | null,
  signIn: SignInRun,
  title?: string,
): Tab {
  return {
    id: `stub:terminal:${crypto.randomUUID()}`,
    kind: "stub",
    stub: "terminal",
    title: title ?? (signIn.server ? `Sign in to ${signIn.server}` : "Sign in"),
    worktree,
    signIn,
  };
}

/** A login ends with the session that asked for it, not with the app: it is never written to disk. */
export const isSignInTab = (tab: Tab) => tab.kind === "stub" && tab.signIn !== undefined;

/**
 * `recent` is the order tabs were last on screen in, newest first, so a
 * worktree can bring back the tab last used there. A strip saved before it
 * existed has none, and reads as its active tab, then the rightmost.
 */
export type TabState = {
  tabs: Tab[];
  activeId: string | null;
  closed: ClosedTab[];
  recent?: string[];
  /** Worktrees whose tabs are folded into one chip, all together only. */
  collapsed?: string[];
  /**
   * Which tab opened which, by id, the way Chromium keeps it: closing a tab
   * hands the screen to its family before its neighbour. Kept for the run only.
   */
  openers?: Record<string, string>;
  /** A tab opened for a quick look (⌘T): it forgets its opener once another tab comes on screen. */
  lookup?: string;
};

/**
 * A tab in the reopen stack, with where it stood: past the tab then on its
 * left (`null` when it led the strip), else at its index once that one is gone.
 */
export type ClosedTab = Tab & { closedAt?: { after: string | null; index: number } };

/** Which tabs a strip shows; the ones folded into a chip are left out. */
export type Visible = (tab: Tab) => boolean;

export const NO_TABS: TabState = { tabs: [], activeId: null, closed: [] };

export const CLOSED_LIMIT = 10;

/**
 * Opens a tab, or focuses it if it is already open. `after` places it next to
 * the tab that asked for it, and `at` at an index; `background` leaves the
 * active tab alone.
 *
 * `opener` is the tab a link was followed from: the new one is its child and,
 * unplaced, lands beside it — past the children it already opened when it
 * opens behind. `lookup` makes the tab on screen its opener only until another
 * tab comes up, the way Chromium's ⌘T does: closed right away, it hands back
 * where you were.
 *
 * `into` is a blank tab the pick fills: see `fillBlankTab`.
 */
export function openTab(
  state: TabState,
  tab: Tab,
  {
    after,
    at,
    background = false,
    opener,
    lookup = false,
    into,
  }: { after?: string; at?: number; background?: boolean; opener?: string; lookup?: boolean; into?: string } = {},
): TabState {
  if (into !== undefined && !isBlankTab(tab) && !tab.pinned && isBlankTab(state.tabs.find((t) => t.id === into))) {
    return fillBlankTab(state, into, tab);
  }
  // A tab already open comes up, even one asked for behind.
  if (state.tabs.some((t) => t.id === tab.id)) return switchTo(state, tab.id);
  const from = opener ?? (lookup ? state.activeId : null);
  const parent = from !== null && state.tabs.some((t) => t.id === from) ? from : null;
  // Pinned tabs lead the strip: a pinned one lands among them, at their end
  // unless placed, any other past them.
  const pins = pinnedCount(state.tabs);
  const anchor = after ?? (opener !== undefined && parent !== null ? lastOpenedBy(state, parent, background) : undefined);
  const anchorAt = anchor === undefined ? -1 : state.tabs.findIndex((t) => t.id === anchor);
  const wanted = Math.min(at ?? (anchorAt === -1 ? state.tabs.length : anchorAt + 1), state.tabs.length);
  const index = tab.pinned ? Math.min(wanted, pins) : Math.max(pins, wanted);
  const tabs = [...state.tabs.slice(0, index), tab, ...state.tabs.slice(index)];
  const next: TabState = background ? { ...state, tabs } : { ...moveTo(state, tab.id), tabs };
  if (parent === null) return next;
  // One family at a time: a tab opened in front starts a new one.
  const openers = { ...(background ? next.openers : undefined), [tab.id]: parent };
  const marked: TabState = { ...next, openers };
  if (!background) delete marked.lookup;
  return lookup && opener === undefined ? { ...marked, lookup: tab.id } : marked;
}

/**
 * What was picked in blank tab `blankId` takes its seat: its place in the
 * strip, who opened it and its quick look, so closing it right away still
 * hands back where ⌘T was pressed. A pick that is already open comes up and the
 * blank tab goes, the way Chromium's "switch to tab" leaves no empty tab
 * behind. Only a blank tab on screen moves the screen: one left while its pick
 * was on its way (a session being made) fills in place, behind. With the blank
 * tab gone the pick lands nowhere.
 */
export function fillBlankTab(state: TabState, blankId: string, tab: Tab): TabState {
  const seat = state.tabs.findIndex((t) => t.id === blankId);
  if (seat === -1 || !isBlankTab(state.tabs[seat])) return state;
  const onScreen = state.activeId === blankId;
  if (state.tabs.some((t) => t.id === tab.id)) {
    const shown = onScreen ? switchTo(state, tab.id) : state;
    return withoutTab(shown, blankId, shown.closed);
  }
  const tabs = state.tabs.slice();
  tabs[seat] = tab;
  const next: TabState = { ...state, tabs, activeId: onScreen ? tab.id : state.activeId };
  if (state.openers) {
    const openers = reparent(state.openers, blankId);
    const parent = state.openers[blankId];
    if (parent !== undefined) openers[tab.id] = parent;
    next.openers = openers;
  }
  if (state.lookup === blankId) next.lookup = tab.id;
  return next;
}

/**
 * Where a link from `opener` lands: right past it when it opens in front, else
 * past the run of tabs it already opened, so links opened behind keep their order.
 */
function lastOpenedBy(state: TabState, opener: string, background: boolean): string {
  if (!background) return opener;
  const openers = state.openers ?? {};
  const descends = (id: string) => {
    for (let at: string | undefined = openers[id], hops = 0; at !== undefined && hops < state.tabs.length; at = openers[at], hops += 1)
      if (at === opener) return true;
    return false;
  };
  let last = opener;
  for (const tab of state.tabs.slice(state.tabs.findIndex((t) => t.id === opener) + 1)) {
    if (!descends(tab.id)) break;
    last = tab.id;
  }
  return last;
}

/** `openers` without `id`'s own entry. */
function forget(openers: Record<string, string> = {}, id: string): Record<string, string> {
  if (!(id in openers)) return openers;
  const rest = { ...openers };
  delete rest[id];
  return rest;
}

/** The screen moves to `id`. A quick look forgets its opener once it is left. */
function moveTo(state: TabState, id: string | null): TabState {
  if (state.activeId === id) return state;
  if (state.lookup === undefined || state.lookup !== state.activeId) return { ...state, activeId: id };
  const next: TabState = { ...state, activeId: id, openers: forget(state.openers, state.lookup) };
  delete next.lookup;
  return next;
}

/**
 * The user brought `id` on screen. A move within a family — to a tab's opener,
 * a child or a sibling — keeps who opened what; a jump anywhere else forgets it
 * all, as Chromium does, and closing a tab then hands the screen to its neighbour.
 */
function switchTo(state: TabState, id: string | null): TabState {
  if (state.activeId === id) return state;
  const openers = state.openers ?? {};
  const old = state.activeId;
  const oldOpener = (old !== null && openers[old]) || null;
  const newOpener = (id !== null && openers[id]) || null;
  const next = moveTo(state, id);
  const related = newOpener === oldOpener || newOpener === old || oldOpener === id;
  if (related || !next.openers || Object.keys(next.openers).length === 0) return next;
  const forgotten: TabState = { ...next, openers: {} };
  delete forgotten.lookup;
  return forgotten;
}

/**
 * The openers once `gone` leaves, as Chromium keeps them: the tabs it opened
 * pass to its own opener.
 */
function reparent(openers: Record<string, string>, gone: string): Record<string, string> {
  const up = openers[gone];
  const out: Record<string, string> = {};
  for (const [child, by] of Object.entries(openers)) {
    if (child === gone) continue;
    const next = by === gone ? up : by;
    if (next !== undefined && next !== child) out[child] = next;
  }
  return out;
}

/** What a page writes back to its tab. */
export type BrowserTabPatch = { url?: string; title?: string; icon?: string };

/** A page committed a navigation or changed its title or favicon. Same state back when nothing moved. */
export function patchBrowserTab(
  state: TabState,
  id: string,
  patch: BrowserTabPatch,
): TabState {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const tab = state.tabs[index];
  if (!tab || tab.kind !== "browser") return state;
  // A file's URL lasts one run; the tab finds the file again by its path.
  const url = tab.file ? tab.url : (patch.url ?? tab.url);
  const title = patch.title ?? tab.title;
  // An empty icon is a page that has none.
  const icon = patch.icon === undefined ? tab.icon : patch.icon || undefined;
  if (url === tab.url && title === tab.title && icon === tab.icon) return state;
  const next: typeof tab = { ...tab, url, title };
  if (icon === undefined) delete next.icon;
  else next.icon = icon;
  const tabs = state.tabs.slice();
  tabs[index] = next;
  return { ...state, tabs };
}

function withoutTab(state: TabState, id: string, closed: ClosedTab[], visible?: Visible): TabState {
  const next: TabState = {
    ...state,
    tabs: state.tabs.filter((t) => t.id !== id),
    activeId: state.activeId === id ? successorId(state, id, visible) : state.activeId,
    closed,
  };
  if (state.openers) next.openers = reparent(state.openers, id);
  if (state.lookup === id) delete next.lookup;
  return next;
}

export function closeTab(state: TabState, id: string, visible?: Visible): TabState {
  const index = state.tabs.findIndex((t) => t.id === id);
  const tab = state.tabs[index];
  if (!tab) return state;
  // An empty tab is nothing to get back.
  if (isBlankTab(tab)) return withoutTab(state, id, state.closed, visible);
  const closed: ClosedTab = { ...tab, closedAt: { after: state.tabs[index - 1]?.id ?? null, index } };
  return withoutTab(state, id, [closed, ...state.closed].slice(0, CLOSED_LIMIT), visible);
}

/** Its session is gone, so the tab must not land in the reopen stack. */
export function closeSessionTab(state: TabState, sessionId: string): TabState {
  const tab = state.tabs.find((t) => t.kind === "session" && t.sessionId === sessionId);
  return tab ? withoutTab(state, tab.id, state.closed) : state;
}

/**
 * A subagent's tab is not kept: the parent's tab takes its place (or its seat
 * in the strip), active when the subagent's was. Never lands in the reopen stack.
 */
export function childTabToParent(state: TabState, childTabId: string, parentTab: Tab): TabState {
  if (!state.tabs.some((t) => t.id === childTabId)) return state;
  const has = state.tabs.some((t) => t.id === parentTab.id);
  const tabs = state.tabs.flatMap((t) => (t.id === childTabId ? (has ? [] : [parentTab]) : [t]));
  const next: TabState = { ...state, tabs, activeId: state.activeId === childTabId ? parentTab.id : state.activeId };
  if (state.openers) next.openers = reparent(state.openers, childTabId);
  if (state.lookup === childTabId) delete next.lookup;
  return next;
}

/** The last tab closed, back where it stood, the way a browser's ⌘⇧T brings it. */
export function reopenTab(state: TabState): TabState {
  const [closed, ...rest] = state.closed;
  if (!closed) return state;
  return reopenAt({ ...state, closed: rest }, closed);
}

/** A closed tab back where it was: after the tab it stood after, else at its old index. */
function reopenAt(state: TabState, closed: ClosedTab): TabState {
  const { closedAt, ...tab } = closed;
  const left = closedAt?.after ? state.tabs.findIndex((t) => t.id === closedAt.after) : -1;
  const at = closedAt?.after === null ? 0 : left === -1 ? closedAt?.index : left + 1;
  return openTab(state, tab as Tab, at === undefined ? {} : { at });
}

/**
 * A page named by its id, brought to the front: open, it is selected; closed this run, it comes back where it
 * was; with only its saved stack left (`saved`, its page then), it opens at the end under the same id, which
 * restores its history.
 */
export function bringPage(state: TabState, id: string, saved?: { url: string; title: string }): TabState {
  if (state.tabs.some((tab) => tab.id === id)) return selectTab(state, id);
  const closed = state.closed.find((tab) => tab.id === id);
  if (closed) return reopenAt({ ...state, closed: state.closed.filter((tab) => tab !== closed) }, closed);
  return saved ? openTab(state, { id, kind: "browser", url: saved.url, title: saved.title }) : state;
}

/** Chromium's Ctrl+Tab: strip order, wrapping at both ends, past the tabs folded away. */
export function stepTab(state: TabState, delta: number, visible: Visible = () => true): TabState {
  const { activeId } = state;
  const tabs = state.tabs.filter((tab) => tab.id === activeId || visible(tab));
  if (tabs.length === 0) return state;
  const index = tabs.findIndex((tab) => tab.id === activeId);
  const next = (((index === -1 ? 0 : index + delta) % tabs.length) + tabs.length) % tabs.length;
  return switchTo(state, tabs[next]?.id ?? activeId);
}

/** Browser Cmd+1-8; Cmd+9 is the last tab, so pass -1. */
export function activateTab(state: TabState, index: number): TabState {
  const tab = index < 0 ? state.tabs.at(-1) : state.tabs[index];
  return tab ? switchTo(state, tab.id) : state;
}

/** A strip whose page on screen may be what took the app down: the tab used last that is no page takes over. */
export function offPages(state: TabState): TabState {
  const isPage = (id: string | null) => state.tabs.some((tab) => tab.id === id && tab.kind === "browser");
  if (!isPage(state.activeId)) return state;
  const others = state.tabs.flatMap((tab) => (tab.kind === "browser" ? [] : [tab.id]));
  const next = (state.recent ?? []).find((id) => others.includes(id)) ?? others[0] ?? null;
  return { ...state, activeId: next };
}

export function selectTab(state: TabState, id: string | null): TabState {
  return switchTo(state, id);
}

/**
 * The strip was dragged into a new order. An order that no longer names exactly
 * the open tabs is stale and dropped, and so is one that mixes the pinned in.
 */
export function reorderTabs(state: TabState, ids: string[]): TabState {
  const byId = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const tabs = ids.flatMap((id) => byId.get(id) ?? []);
  if (tabs.length !== state.tabs.length || new Set(ids).size !== ids.length) return state;
  if (pinnedCount(tabs) !== pinnedCount(state.tabs) || tabs.some((tab, at) => tab.pinned && at >= pinnedCount(tabs)))
    return state;
  return tabs.every((tab, index) => tab === state.tabs[index]) ? state : { ...state, tabs };
}

/** How many tabs lead the strip pinned. */
function pinnedCount(tabs: Tab[]): number {
  const at = tabs.findIndex((tab) => !tab.pinned);
  return at === -1 ? tabs.length : at;
}

/** Pinned first, each side in the order it had. */
export function pinnedFirst(tabs: Tab[]): Tab[] {
  const pinned = tabs.filter((tab) => tab.pinned);
  return pinned.length === pinnedCount(tabs) ? tabs : [...pinned, ...tabs.filter((tab) => !tab.pinned)];
}

/** Pins a tab after the ones already pinned, the way Chromium does. A blank tab is a seat for what comes next, never pinned. */
export function pinTab(state: TabState, id: string): TabState {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab || tab.pinned || isBlankTab(tab)) return state;
  const rest = state.tabs.filter((t) => t.id !== id);
  const at = pinnedCount(rest);
  return { ...state, tabs: [...rest.slice(0, at), { ...tab, pinned: true }, ...rest.slice(at)] };
}

/** Unpins a tab to the head of the unpinned ones, right past the pinned. */
export function unpinTab(state: TabState, id: string): TabState {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab?.pinned) return state;
  const rest = state.tabs.filter((t) => t.id !== id);
  const at = pinnedCount(rest);
  const unpinned = { ...tab };
  delete unpinned.pinned;
  return { ...state, tabs: [...rest.slice(0, at), unpinned, ...rest.slice(at)] };
}

/** The tabs in the order they were last on screen, newest first; the ones never shown are left out. */
export function recentIds(state: TabState): string[] {
  const open = new Set(state.tabs.map((tab) => tab.id));
  const ids = [...(state.activeId ? [state.activeId] : []), ...(state.recent ?? [])];
  return ids.filter((id, at) => open.has(id) && ids.indexOf(id) === at);
}

/** `recent` brought up to date: the tab on screen first, and no tab that has closed. Same state back when it already is. */
export function withRecent(state: TabState): TabState {
  const recent = recentIds(state);
  const prior = state.recent ?? [];
  const same = recent.length === prior.length && recent.every((id, at) => id === prior[at]);
  return same ? state : { ...state, recent };
}

/** The tab last on screen of those `keep` takes, else the rightmost of them. */
export function lastUsed(state: TabState, keep: (tab: Tab) => boolean = () => true): Tab | null {
  const byId = new Map(state.tabs.map((tab) => [tab.id, tab]));
  for (const id of recentIds(state)) {
    const tab = byId.get(id);
    if (tab && keep(tab)) return tab;
  }
  return [...state.tabs].reverse().find(keep) ?? null;
}

/**
 * After closing the active tab, the screen goes where Chromium sends it: to a
 * tab it opened, else to a sibling (a tab its opener opened), else to its
 * opener; each looked for rightward first, then leftward. With no family left,
 * to the neighbour. A tab folded away is passed over.
 */
function successorId(state: TabState, closingId: string, visible: Visible = () => true): string | null {
  const index = state.tabs.findIndex((t) => t.id === closingId);
  const openers = state.openers ?? {};
  const around = [...state.tabs.slice(index + 1), ...state.tabs.slice(0, index).reverse()].filter(visible);
  const opener = openers[closingId];
  const family =
    around.find((tab) => openers[tab.id] === closingId) ??
    (opener === undefined
      ? undefined
      : (around.find((tab) => openers[tab.id] === opener) ?? around.find((tab) => tab.id === opener)));
  return family?.id ?? neighbourId(state.tabs, closingId, visible);
}

/**
 * The nearest shown neighbour of a tab, the right one first; with none shown,
 * the nearest folded one.
 */
function neighbourId(tabs: Tab[], closingId: string, visible: Visible = () => true): string | null {
  const index = tabs.findIndex((t) => t.id === closingId);
  if (index === -1) return null;
  const right = tabs.slice(index + 1);
  const left = tabs.slice(0, index).reverse();
  return (
    right.find(visible)?.id ?? left.find(visible)?.id ?? right[0]?.id ?? left[0]?.id ?? null
  );
}

/** Restores what `state_set` wrote. Anything that no longer parses is dropped, not thrown. */
export function parseTabs(raw: string | null): TabState {
  if (!raw) return NO_TABS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return NO_TABS;
    const {
      tabs,
      activeId: savedActive,
      recent,
      collapsed,
    } = parsed as { tabs?: unknown; activeId?: unknown; recent?: unknown; collapsed?: unknown };
    if (!Array.isArray(tabs)) return NO_TABS;
    let activeId = savedActive;
    const kept = pinnedFirst(
      tabs.flatMap((value: unknown) => {
        if (isBrowserFileTab(value)) {
          // A PDF or a video opened in a file tab before pages showed them.
          const tab = newFileBrowserTab(value.path, value.relative);
          const placed = value.machine ? onMachine(tab, value.machine, value.id === fileTabId(value.path)) : tab;
          if (activeId === value.id) activeId = placed.id;
          return [value.pinned ? { ...placed, pinned: true as const } : placed];
        }
        if (!isLegacyBrowserStub(value)) return isTab(value) ? [value] : [];
        // The browser used to be a placeholder stub; it comes back as a blank page.
        const tab = newBrowserTab();
        if (activeId === value.id) activeId = tab.id;
        return [tab];
      }),
    );
    const open = new Set(kept.map((tab) => tab.id));
    return {
      tabs: kept,
      activeId: kept.some((tab) => tab.id === activeId) ? (activeId as string) : (kept[0]?.id ?? null),
      closed: [],
      ...(Array.isArray(recent) && {
        recent: recent.filter((id): id is string => typeof id === "string" && open.has(id)),
      }),
      ...(Array.isArray(collapsed) &&
        collapsed.length > 0 && {
          collapsed: collapsed.filter((place): place is string => typeof place === "string"),
        }),
    };
  } catch {
    return NO_TABS;
  }
}

function isBrowserFileTab(value: unknown): value is Extract<Tab, { kind: "file" }> {
  return isTab(value) && value.kind === "file" && fileView(value.relative) === "browser";
}

function isLegacyBrowserStub(value: unknown): value is { id: string } {
  if (typeof value !== "object" || value === null) return false;
  const tab = value as { id?: unknown; kind?: unknown; stub?: unknown };
  return tab.kind === "stub" && tab.stub === "browser" && typeof tab.id === "string";
}

function isTab(value: unknown): value is Tab {
  if (typeof value !== "object" || value === null) return false;
  const tab = value as Partial<Tab>;
  if (typeof tab.id !== "string") return false;
  if (tab.pinned !== undefined && tab.pinned !== true) return false;
  if (tab.machine !== undefined && typeof tab.machine !== "string") return false;
  if (tab.kind === "session") return typeof tab.sessionId === "string";
  if (tab.kind === "file") return typeof tab.path === "string" && typeof tab.relative === "string";
  if (tab.kind === "browser")
    return (
      tab.id.startsWith("browser:") &&
      typeof tab.url === "string" &&
      typeof tab.title === "string" &&
      (tab.icon === undefined || typeof tab.icon === "string") &&
      (tab.incognito === undefined || tab.incognito === true) &&
      (tab.file === undefined ||
        (typeof tab.file === "object" &&
          tab.file !== null &&
          typeof tab.file.path === "string" &&
          typeof tab.file.relative === "string"))
    );
  if (tab.kind === "process")
    return (
      typeof tab.processId === "string" &&
      typeof tab.title === "string" &&
      (tab.worktree === null || typeof tab.worktree === "string")
    );
  if (tab.kind === "stub")
    return (
      typeof tab.title === "string" &&
      STUB_KINDS.includes(tab.stub as StubKind) &&
      (tab.worktree === undefined || tab.worktree === null || typeof tab.worktree === "string")
    );
  return false;
}

export function isTurnTab(tab: Tab | null, sessions: Session[]): boolean {
  if (!tab || tab.kind !== "session") return false;
  const session = sessions.find((row) => row.id === tab.sessionId);
  return session !== undefined;
}

/**
 * Which tab the terminal commands aim at: a shell on screen. A session has no
 * terminal: Crew drives its CLI over the provider's protocol.
 */
export function isTerminalTab(tab: Tab | null): boolean {
  return tab?.kind === "stub" && tab.stub === "terminal";
}

/** A path the terminal linked is absolute; a file tab labels itself with the short form. */
export function relativeTo(root: string, path: string): string {
  const base = root.replace(/\/$/, "");
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

export function tabTitle(tab: Tab, sessions: Session[]): string {
  if (tab.kind === "stub" || tab.kind === "process") return tab.title;
  if (tab.kind === "blank") return "New tab";
  if (tab.kind === "browser") return browserTitle(tab.title, tab.url);
  if (tab.kind === "file") return tab.relative.split("/").pop() ?? tab.relative;
  return sessions.find((s) => s.id === tab.sessionId)?.name ?? "Untitled";
}

/** What a page tab reads: its title, else its host, else what a blank tab is called. */
export function browserTitle(title: string, url: string): string {
  if (title.trim()) return title;
  try {
    const { protocol, host } = new URL(url);
    if ((protocol === "http:" || protocol === "https:") && host) return host;
  } catch {
    // Not a URL yet: a blank tab.
  }
  return "New tab";
}

/** Every workspace whose tabs this window has restored, not just the one on screen. */
export type TabRegistry = Record<string, TabState>;

/**
 * A pane outlives the workspace switch that hides it, so two workspaces can
 * hold a tab of the same id — `stub:terminal` does — and the pty behind it is
 * keyed by this, not by the tab.
 */
export const paneId = (workspaceId: string, tabId: string) => `${workspaceId}/${tabId}`;

export type Pane = { id: string; workspaceId: string; tab: Tab; visible: boolean };

/**
 * Every open tab of every restored workspace. Only one of them is on screen.
 *
 * Listed by id, not in the strip's order: the panes are laid over each other,
 * so their order means nothing on screen, and React moves the element of a keyed
 * child whose place in the list changed. A moved page is destroyed by Electron,
 * and a moved terminal or chat loses its focus and scroll. Dragging a tab, pinning
 * one, a workspace reordered in the rail or a tab opened beside its opener would
 * each do it; by id, a pane keeps its place for as long as it is open.
 */
export function panesOf(registry: TabRegistry, activeWorkspaceId: string | null): Pane[] {
  return Object.entries(registry)
    .flatMap(([workspaceId, state]) =>
      state.tabs.map((tab) => ({
        id: paneId(workspaceId, tab.id),
        workspaceId,
        tab,
        visible: workspaceId === activeWorkspaceId && tab.id === state.activeId,
      })),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}
