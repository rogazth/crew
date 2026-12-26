import { create } from "zustand";
import { persist } from "./persist";
import { client } from "../lib/client";
import { newIdOf } from "../lib/client/registry";
import { fileKey, type FilePlace } from "../lib/filePlace";
import type { CentralJoinPair } from "../lib/protocol";
import { togglePanel, useFrame } from "./frame";
import { matches, onMedia, TIGHT } from "./media";
import { onSessionsGone, onSessionsWhole } from "./sessions";
import { useWorkspaces } from "./workspaces";

export const PLACES = ["library", "routines", "services"] as const;
export type Place = (typeof PLACES)[number];

/**
 * A tab of either side. A chat, a bot's profile, a file, a place, the files, the search, the browser's history and the bot that is being made have one each, so their key says which they are. There are as many pages and terminals as the
 * person opens. A private page is never kept: neither when the window closes nor among the closed tabs.
 */
export type Tab =
  | { key: string; kind: "session"; sessionId: string }
  | { key: string; kind: "profile"; sessionId: string }
  | { key: string; kind: "place"; place: Place }
  | { key: string; kind: "browser"; pageId: string; private?: true }
  | { key: string; kind: "terminal"; terminalId: string }
  | { key: string; kind: "history" }
  /** The folders of the workspace, and what is in them. */
  | { key: string; kind: "files" }
  | ({ key: string; kind: "file"; passing?: true } & FilePlace)
  /** What was said and what files say, looked through whole. */
  | { key: string; kind: "search" }
  | { key: string; kind: "new-bot" }
  | { key: string; kind: "new" };

/** `passing`: opened to look at. The next one of its kind takes its place, unless it is kept. */
type Keyed = { key: string; kind: string; private?: true; passing?: true };

/**
 * A strip always has a tab open: the last one to close leaves a new tab. `trail` is the tabs the open one was opened from, the nearest
 * last: closing it goes back along them, as in a browser. Going to another tab ends it.
 */
export type Strip<T extends { key: string } = Tab> = { tabs: T[]; active: string; trail?: string[] };

export type TabSide = "middle" | "right";
/** A tab that was closed, and its place in that side's strip then. */
export type ClosedTab<T extends { key: string } = Tab> = { tab: T; side: TabSide; at: number };
/** A workspace's two strips, and what can be opened again, the last closed first. What there is one of is in one strip at most; each may have a new tab. */
export type Sides<T extends { key: string } = Tab> = Record<TabSide, Strip<T>> & { reopen?: ClosedTab<T>[] };

/** How many closed tabs are remembered. */
const REMEMBERED = 25;

export const sessionTab = (sessionId: string): Tab => ({ key: `session:${sessionId}`, kind: "session", sessionId });
/** Who a bot is, what it knows and what it made. */
export const profileTab = (sessionId: string): Tab => ({ key: `profile:${sessionId}`, kind: "profile", sessionId });
export const placeTab = (place: Place): Tab => ({ key: `place:${place}`, kind: "place", place });
/** A strip has one new tab at most: asking for another goes to it. */
const NEW = { key: "new", kind: "new" } as const;
/** What agents call a page's tab too: crewd and main know it by this key. */
export const browserTab = (pageId: string, isPrivate = false): Tab => ({ key: `browser:${pageId}`, kind: "browser", pageId, ...(isPrivate && { private: true }) });
export const terminalTab = (terminalId: string): Tab => ({ key: `terminal:${terminalId}`, kind: "terminal", terminalId });
export const filesTab = (): Tab => ({ key: "files", kind: "files" });
export const fileTab = ({ envId, path }: FilePlace, passing = false): Tab => ({ key: `file:${fileKey({ envId, path })}`, kind: "file", envId, path, ...(passing && { passing: true }) });
export const historyTab = (): Tab => ({ key: "history", kind: "history" });
export const searchTab = (): Tab => ({ key: "search", kind: "search" });
/** Its chat takes its place once it is made. */
export const newBotTab = (): Tab => ({ key: "new-bot", kind: "new-bot" });
const newTab = () => NEW;

/** What a strip nobody has opened yet shows. Always the same one, so reading it twice is no change. */
const BLANK: Strip = { tabs: [NEW], active: NEW.key };
const BLANKS: Sides = { middle: BLANK, right: BLANK };

const openTabOf = <T extends Keyed>({ tabs, active }: Strip<T>) => tabs.find((tab) => tab.key === active);

/** Goes to a tab that is there. */
export function wentTo<T extends Keyed>(strip: Strip<T>, key: string): Strip<T> {
  return strip.active === key ? strip : { ...strip, active: key, trail: [] };
}

/** Brings a tab in and opens it. It takes the place of an open new tab, which `at` does not count. */
function put<T extends Keyed>({ tabs, active, trail = [] }: Strip<T>, tab: T, at: number): Strip<T> {
  const over = tabs.find((held) => held.key === active && held.kind === "new");
  return { tabs: tabs.filter((held) => held !== over).toSpliced(at, 0, tab), active: tab.key, trail: over ? trail : [...trail, active] };
}

/** Goes to the tab, bringing it in if it is not there: after the open one, and a new tab at the end. */
export function opened<T extends Keyed>(strip: Strip<T>, tab: T): Strip<T> {
  const { tabs, active, trail = [] } = strip;
  if (tabs.some((held) => held.key === tab.key)) {
    // Asking for a new tab that is there is opening it: closed, it goes back too.
    return tab.kind === "new" && active !== tab.key ? { ...strip, active: tab.key, trail: [...trail, active] } : wentTo(strip, tab.key);
  }
  if (tab.kind === "new") return put(strip, tab, tabs.length);
  const at = tabs.findIndex((held) => held.key === active);
  return put(strip, tab, openTabOf(strip)?.kind === "new" ? at : at + 1);
}

/** Goes to a tab that is only passing, in the place of the one that was. It takes an open new tab's too. */
export function passed<T extends Keyed>(strip: Strip<T>, tab: T): Strip<T> {
  const gone = strip.tabs.find((held) => held.passing);
  if (!gone || strip.tabs.some((held) => held.key === tab.key)) return opened(strip, tab);
  const { active, trail = [] } = strip;
  const tabs = strip.tabs.flatMap((held) => (held === gone ? [tab] : held.kind === "new" && held.key === active ? [] : [held]));
  const way = active === gone.key ? trail : [...trail, active];
  return { tabs, active: tab.key, trail: way.filter((key) => tabs.some((held) => held.key === key)) };
}

/** The strip with that tab there to stay. */
export function kept<T extends Keyed>(strip: Strip<T>, key: string): Strip<T> {
  if (!strip.tabs.some((tab) => tab.key === key && tab.passing)) return strip;
  return { ...strip, tabs: strip.tabs.map((tab) => (tab.key === key ? { ...tab, passing: undefined } : tab)) };
}

/** The strip without those tabs. The open one hands over to the one it was opened from, else to the one after it, or before it at the end. */
export function closed<T extends Keyed>(strip: Strip<T>, goes: (tab: T) => boolean, blank: () => T): Strip<T> {
  const tabs = strip.tabs.filter((tab) => !goes(tab));
  if (tabs.length === strip.tabs.length) return strip;
  if (tabs.length === 0) {
    const tab = blank();
    return { tabs: [tab], active: tab.key };
  }
  const trail = (strip.trail ?? []).filter((key) => tabs.some((tab) => tab.key === key));
  if (tabs.some((tab) => tab.key === strip.active)) return { tabs, active: strip.active, trail };
  const at = strip.tabs.findIndex((tab) => tab.key === strip.active);
  const next = strip.tabs.slice(at).find((tab) => !goes(tab)) ?? tabs.at(-1)!;
  return { tabs, active: trail.at(-1) ?? next.key, trail: trail.slice(0, -1) };
}

/** Closes tabs of a side and remembers them, as if one after another, so `reopened` brings each back where it was. */
export function shut<T extends Keyed>(sides: Sides<T>, side: TabSide, goes: (tab: T) => boolean, blank: () => T): Sides<T> {
  const strip = closed(sides[side], goes, blank);
  if (strip === sides[side]) return sides;
  const reopen = [...(sides.reopen ?? [])];
  let before = 0;
  sides[side].tabs.forEach((tab, at) => {
    if (!goes(tab)) return;
    if (tab.kind !== "new" && !tab.private) reopen.unshift({ tab, side, at: at - before });
    before++;
  });
  return { ...sides, [side]: strip, reopen: reopen.slice(0, REMEMBERED) };
}

/** Where the next tab to open again is remembered: one that came back by another way is passed over. */
const nextClosed = <T extends Keyed>(sides: Sides<T>) => (sides.reopen ?? []).findIndex(({ tab }) => !sideOf(sides, tab.key));

/** The last closed tab back where it was, as the open one; at the end if that place is gone. */
export function reopened<T extends Keyed>(sides: Sides<T>): Sides<T> {
  const next = nextClosed(sides);
  const last = sides.reopen?.[next];
  if (!last) return sides;
  return { ...sides, [last.side]: put(sides[last.side], last.tab, last.at), reopen: sides.reopen!.slice(next + 1) };
}

/** The side that has the tab, if any. */
export function sideOf<T extends { key: string }>(sides: Sides<T>, key: string): TabSide | undefined {
  return (["middle", "right"] as const).find((side) => sides[side].tabs.some((tab) => tab.key === key));
}

/**
 * The tab put in a side's strip and opened there: `at` counts that strip's tabs without it, and without the open new tab, whose
 * place it takes when it comes from the other side.
 */
export function moved<T extends Keyed>(sides: Sides<T>, key: string, side: TabSide, at: number, blank: () => T): Sides<T> {
  const from = sideOf(sides, key);
  const tab = from && sides[from].tabs.find((held) => held.key === key);
  if (!tab || tab.kind === "new") return sides;
  if (from !== side) return { ...sides, [from]: closed(sides[from], (held) => held === tab, blank), [side]: put(sides[side], tab, at) };
  const strip = wentTo(sides[side], key);
  return { ...sides, [side]: { ...strip, tabs: strip.tabs.filter((held) => held !== tab).toSpliced(at, 0, tab) } };
}

/** Two workspaces are one: on each side `into`'s tabs, then those only `from` had. */
export function merged<T extends Keyed>(into: Sides<T> | undefined, from: Sides<T>): Sides<T> {
  if (!into) return from;
  const add = (side: TabSide): Strip<T> => ({ ...into[side], tabs: [...into[side].tabs, ...from[side].tabs.filter((tab) => tab.kind !== "new" && !sideOf(into, tab.key))] });
  return { middle: add("middle"), right: add("right"), reopen: [...(into.reopen ?? []), ...(from.reopen ?? [])].slice(0, REMEMBERED) };
}

/** Version 1 let a strip have any number of new tabs, each with a key of its own. */
export function oneNewTab(strips: Record<string, Strip>): Record<string, Strip> {
  return Object.fromEntries(
    Object.entries(strips).map(([id, { tabs, active }]) => {
      const open = tabs.find((tab) => tab.key === active);
      const kept = tabs.find((tab) => tab.kind === "new" && tab.key === active) ?? tabs.find((tab) => tab.kind === "new");
      return [id, { tabs: tabs.flatMap((tab): Tab[] => (tab.kind !== "new" ? [tab] : tab === kept ? [NEW] : [])), active: open?.kind === "new" ? NEW.key : active }];
    }),
  );
}

/** Until version 3 only the middle's strip was kept. */
export function withRight(strips: Record<string, Strip>): Record<string, Sides> {
  return Object.fromEntries(Object.entries(oneNewTab(strips)).map(([id, middle]) => [id, { middle, right: BLANK }]));
}

/** What is kept when the window closes: everything but the private pages. */
export function keptStrips(strips: Record<string, Sides>): Record<string, Sides> {
  const secret = (tab: Tab) => tab.kind === "browser" && tab.private === true;
  return Object.fromEntries(
    Object.entries(strips).map(([id, sides]) => [id, { ...sides, middle: closed(sides.middle, secret, newTab), right: closed(sides.right, secret, newTab) }]),
  );
}

type Tabs = {
  /** By workspace. */
  strips: Record<string, Sides>;
  /** The side the person used last, which the keyboard acts on. Never the right one while it does not show. */
  side: TabSide;
};

export const useTabs = create<Tabs>()(
  persist((): Tabs => ({ strips: {}, side: "middle" }), {
    name: "crew:tabs",
    version: 3,
    partialize: ({ strips }) => ({ strips: keptStrips(strips) }),
    migrate: (old) => ({ strips: withRight((old as { strips: Record<string, Strip> }).strips) }),
  }),
);

export const sidesOf = (state: Tabs, workspaceId: string | null): Sides => (workspaceId ? state.strips[workspaceId] : undefined) ?? BLANKS;
/** A side's strip: with none named, the one the person used last. */
export const stripOf = (state: Tabs, workspaceId: string | null, side: TabSide = state.side): Strip => sidesOf(state, workspaceId)[side];
/** Whether that chat is the open tab of the side the person used last. */
export const isOpen = (state: Tabs, workspaceId: string, sessionId: string): boolean => {
  const tab = activeTab(stripOf(state, workspaceId));
  return tab.kind === "session" && tab.sessionId === sessionId;
};
export const activeTab = (strip: Strip): Tab => strip.tabs.find((tab) => tab.key === strip.active) ?? strip.tabs[0]!;

function changeSides(workspaceId: string, to: (sides: Sides) => Sides) {
  useTabs.setState((state) => {
    const sides = sidesOf(state, workspaceId);
    const next = to(sides);
    return next === sides ? state : { strips: { ...state.strips, [workspaceId]: next } };
  });
}

function change(workspaceId: string, side: TabSide, to: (strip: Strip) => Strip) {
  changeSides(workspaceId, (sides) => {
    const strip = to(sides[side]);
    return strip === sides[side] ? sides : { ...sides, [side]: strip };
  });
}

const rightShows = () => {
  const { panel, panelOver } = useFrame.getState();
  return matches(TIGHT) ? panelOver : panel;
};

/** The person is on that side: the keyboard acts there, and the sidebar marks its open tab. */
export function goToSide(side: TabSide) {
  if (useTabs.getState().side !== side) useTabs.setState({ side });
}

/** Goes to that side, showing the right one if it was closed. */
function showSide(side: TabSide) {
  if (side === "right" && !rightShows()) togglePanel(matches(TIGHT));
  goToSide(side);
}

/** Opens a tab in a side, or goes to the side that already has it: a chat, a place and the history are in one at most. `moveTab` changes its side. */
export function openTab(workspaceId: string, tab: Tab, side: TabSide = "middle") {
  const at = (tab.kind !== "new" && sideOf(sidesOf(useTabs.getState(), workspaceId), tab.key)) || side;
  change(workspaceId, at, (strip) => (tab.kind === "file" && tab.passing ? passed(strip, tab) : opened(strip, tab)));
  showSide(at);
}

/** A tab that was passing is one of the person's: they said so, or wrote in it. In every workspace that has it. */
export function keepTab(key: string) {
  for (const [id, sides] of Object.entries(useTabs.getState().strips)) {
    const side = sideOf(sides, key);
    if (side) change(id, side, (strip) => kept(strip, key));
  }
}

export const openSession = (workspaceId: string, sessionId: string, side?: TabSide) => openTab(workspaceId, sessionTab(sessionId), side);
export const openPlace = (workspaceId: string, place: Place, side?: TabSide) => openTab(workspaceId, placeTab(place), side);


/** Every terminal is another one. Its id, which its own code starts it by. */
export function openTerminal(workspaceId: string, side?: TabSide): string {
  const terminalId = crypto.randomUUID();
  openTab(workspaceId, terminalTab(terminalId), side);
  return terminalId;
}

/** The person asked for a new tab, or went to the one there is: by its tab, or going round the strip. */
export type NewTabBy = "asked" | "went";
const newTabListeners = new Set<(workspaceId: string, side: TabSide, by: NewTabBy) => void>();
/** Hears the person come to a side's new tab, also when it is the open one and so nothing changes. Not when it shows by itself. */
export function onNewTab(listener: (workspaceId: string, side: TabSide, by: NewTabBy) => void) {
  newTabListeners.add(listener);
}
function sayNewTab(workspaceId: string, side: TabSide, by: NewTabBy) {
  if (stripOf(useTabs.getState(), workspaceId, side).active !== NEW.key) return;
  for (const listener of newTabListeners) listener(workspaceId, side, by);
}

export function openNewTab(workspaceId: string, side: TabSide = "middle") {
  openTab(workspaceId, NEW, side);
  sayNewTab(workspaceId, side, "asked");
}
/** Puts a tab at a place of either strip and opens it there (`moved`); with no place, at the end. */
export function moveTab(workspaceId: string, key: string, side: TabSide, at = Infinity) {
  keepTab(key);
  changeSides(workspaceId, (sides) => moved<Tab>(sides, key, side, at, newTab));
  showSide(side);
}
export function selectTab(workspaceId: string, side: TabSide, key: string) {
  change(workspaceId, side, (strip) => wentTo(strip, key));
  sayNewTab(workspaceId, side, "went");
}

/** Which tabs of a strip go, when closing from one of them. */
export type Closing = "it" | "others" | "after";

/**
 * One time that the person closes tabs. `answers`: it is of the one tab they have before them, so it may be the answer to what that one asks. Closing
 * others along with it is never a yes to what one of them asked before.
 */
export type CloseAct = { answers: boolean };
/** Who may keep a tab the person closes: a terminal with something running asks first. True: it stays. */
type Holds = (workspaceId: string, side: TabSide, tab: Tab, act: CloseAct) => boolean;
const holders = new Set<Holds>();
export function holdClosing(holds: Holds) {
  holders.add(holds);
}

export function closeTab(workspaceId: string, side: TabSide, key: string, closing: Closing = "it") {
  const strip = stripOf(useTabs.getState(), workspaceId, side);
  const goes = closes(strip, key, closing);
  const act = { answers: closing === "it" && strip.active === key };
  // Asked before anything changes: who holds one may change the strips itself.
  const going = new Set(strip.tabs.filter((tab) => goes(tab) && ![...holders].some((holds) => holds(workspaceId, side, tab, act))));
  if (going.size > 0) changeSides(workspaceId, (sides) => shut<Tab>(sides, side, (tab) => going.has(tab), newTab));
}

export function closes<T extends Keyed>({ tabs }: Strip<T>, key: string, closing: Closing): (tab: T) => boolean {
  if (closing === "after") {
    const after = tabs.slice(tabs.findIndex((tab) => tab.key === key) + 1);
    return (tab) => after.includes(tab);
  }
  return (tab) => (tab.key === key) === (closing === "it");
}

/** Whether there is a closed tab to bring back. */
export const canReopen = (state: Tabs, workspaceId: string) => nextClosed(sidesOf(state, workspaceId)) >= 0;
export function reopenTab(workspaceId: string) {
  const sides = sidesOf(useTabs.getState(), workspaceId);
  const side = sides.reopen?.[nextClosed(sides)]?.side;
  if (!side) return;
  changeSides(workspaceId, reopened);
  showSide(side);
}

/** Without the chats that no longer are, nor the profiles of their bots, nor the way back to them. */
function closeSessions(sides: Sides, goes: (sessionId: string) => boolean): Sides {
  const dead = (tab: Tab) => (tab.kind === "session" || tab.kind === "profile") && goes(tab.sessionId);
  const left = (strip: Strip) => closed(strip, dead, newTab);
  return { middle: left(sides.middle), right: left(sides.right), reopen: (sides.reopen ?? []).filter(({ tab }) => !dead(tab)) };
}

function moveStrips(from: string, into: string) {
  useTabs.setState(({ strips }) => {
    const { [from]: moving, ...rest } = strips;
    return moving ? { strips: { ...rest, [into]: merged(rest[into], moving) } } : {};
  });
}

/** The tab after the open one, or before it; past an end it goes round. */
export function stepTab(workspaceId: string, side: TabSide, by: 1 | -1) {
  change(workspaceId, side, (strip) => {
    const at = strip.tabs.findIndex((tab) => tab.key === strip.active);
    return wentTo(strip, strip.tabs[(at + by + strip.tabs.length) % strip.tabs.length]!.key);
  });
  sayNewTab(workspaceId, side, "went");
}

export function startTabs() {
  onSessionsGone((ids) => {
    useTabs.setState(({ strips }) => ({
      strips: Object.fromEntries(Object.entries(strips).map(([id, sides]) => [id, closeSessions(sides, (session) => ids.has(session))])),
    }));
  });
  // Deleted while the window was closed: nobody said so, but it is not among the ones there are.
  onSessionsWhole((workspaceId, ids) => {
    if (useTabs.getState().strips[workspaceId]) changeSides(workspaceId, (sides) => closeSessions(sides, (session) => !ids.has(session)));
  });
  client.on("workspaces-joined", (payload) => {
    const { from, into } = payload as CentralJoinPair;
    moveStrips(from, into);
  });
  useWorkspaces.subscribe((state, before) => {
    // Another workspace starts from its middle.
    if (state.activeId !== before.activeId) goToSide("middle");
    if (state.list === before.list) return;
    for (const id of Object.keys(useTabs.getState().strips)) {
      const now = newIdOf(id);
      if (now) moveStrips(id, now);
    }
  });
  // The right side, closed, gives the keyboard back.
  const back = () => {
    if (!rightShows()) goToSide("middle");
  };
  useFrame.subscribe(back);
  onMedia(TIGHT, back);
}
