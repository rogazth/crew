import { sectionOf } from "../../features/settings/sections";
import { useInside, type Inside } from "../../features/workspace/pages/inside";
import { leaving, wouldLose } from "../../features/workspace/settings/edit";
import { sectionIn } from "../../features/workspace/settings/sections";
import { closeDrawer, closeDrawers, drawersOpen, onDrawer } from "../../kit/drawers";
import { matches, onMedia, PHONE } from "../../lib/media";
import { closeOver, endPeek, startPeek, useFrame } from "../../state/frame";
import { onNews } from "../../state/goToNews";
import { closeSettings, useSettings } from "../../state/settings";
import { goBack, showInside, subviewOf, useSubviews } from "../../state/subviews";
import { activeTab, openTab, sidesOf, useTabs } from "../../state/tabs";
import { activateWorkspace, useWorkspaces } from "../../state/workspaces";
import { useViewer } from "../../state/viewer";
import { watchScrolls, type Copy } from "./copies";
import { edges } from "./edge";
import { bySwipe, carry, clearNow, clearSoon, lookOf, pass, under, watchEdges, type Carried } from "./pass";
import { LIST, moveTo, nameOf, same, tookPlace, type Fate, type Screen, type Step } from "./stack";

/**
 * The screens of a phone, one over the other: the list, what is opened from it, and what is opened from that. What is open is said by the same
 * state as in the desktop's window, which any part changes as it always did: this follows it, with a step of the browser's history for each
 * screen, so the button, the swipe from the edge and the phone's own way back are all one.
 *
 * As an app of its own on an iPhone all of them are one step (`ONE`). While there is a page behind this one WebKit moves them itself from the edge, with a
 * picture of what was there, and lets no page hear that finger (WKContentViewInteraction.mm, `_touchEventsMustRequireGestureRecognizerToFail`); with
 * none it does not (ViewGestureController::canSwipeInDirection). There is no button of the browser there that would need them.
 */
const ONE = (navigator as { standalone?: boolean }).standalone === true;

type Kept = { i: number; way: Step[]; /** How many drawers were over it. */ drawers: number };

const START: Kept = { i: 0, way: [{ screen: LIST, at: 0 }], drawers: 0 };
/** One that a page of before left may have less in its screens. */
const isWhole = ({ screen }: Step) => screen.on !== "settings" || screen.path !== undefined;
const keptIn = (state: unknown): Kept => ((state as Partial<Kept> | null)?.way?.every(isWhole) ? (state as Kept) : START);

/** Where the browser's history is. */
let at: Kept = START;
/** The page that was under everything, and which time what is open of its place was opened. */
let behind: Screen | null = null;
let visit = 0;
/** The history was told to go somewhere, which it does later: `follow` what is on screen already, from what it was then; `first`, to have it right over the list; `ask` first, back where it was.
 *  `moving`: the one in front is on its way out, or in a finger, and what is under it is not on yet. */
let going: { to: "follow"; from: Screen | null } | { to: "first"; way: Step[] } | { to: "ask" } | { to: "back" } | { to: "moving" } | null = null;
/** A notice opened what comes. */
let apart = false;
/** How each step looked as another went over it, by its place in the way. */
const looks = new Map<number, Copy>();
/** So many are kept: they are whole pages. */
const LOOKS = 6;
/** How the one in front looked before it was changed. */
let looked: Copy | null = null;

const top = () => at.way.at(-1)!.screen;

/** What took the place of a tab that was swapped, as a new session's once it is made. */
const names = new Map<string, string>();
function nameNow(key: string): string {
  const { tabs } = sidesOf(useTabs.getState(), useWorkspaces.getState().activeId).middle;
  for (let name: string | undefined = key; name; name = names.get(name)) if (tabs.some((tab) => tab.key === name) || !names.has(name)) return name;
  return key;
}

function pageNow(): Screen | null {
  const { activeId } = useWorkspaces.getState();
  if (!activeId) return null;
  const tab = activeTab(sidesOf(useTabs.getState(), activeId).middle);
  const view = tab.kind === "place" ? subviewOf(useSubviews.getState(), activeId, tab.place) : null;
  return { on: "page", workspaceId: activeId, tab, inside: view && view.id !== null ? { id: view.id, within: view.within } : null };
}

const spaceOf = (id: string) => useWorkspaces.getState().list.find((space) => space.id === id);

/** The settings that are open, the app's or a workspace's. */
function settingsNow(list: boolean): Screen | null {
  const { open, of, section, inside, errand } = useSettings.getState();
  if (!open) return null;
  const { screen } = at.way.at(-1)!;
  // They are of the one they were opened for: deleted from there, another is on screen before they close.
  const { activeId } = useWorkspaces.getState();
  const workspace = of === "app" ? null : ((screen.on === "settings" && screen.workspace) || activeId);
  // As a page is loaded again they are open before there is any workspace on screen for them to be of.
  if (of === "workspace" && !activeId) return null;
  if (list) return { on: "settings", workspace, section: null, inside: null, path: [], errand };
  const id = workspace ? sectionIn(spaceOf(workspace)?.home ?? false, section) : sectionOf(section).id;
  return { on: "settings", workspace, section: id, inside, path: workspace && id === "context" && inside === "repository" ? useInside.getState().path : [], errand };
}

function now(): Screen | null {
  const list = useFrame.getState().peek === "yes";
  return settingsNow(list) ?? (list ? LIST : pageNow());
}

const viewOf = (screen: Screen | null) =>
  screen?.on === "page" && screen.tab.kind === "place" ? { ...screen, place: screen.tab.place, view: subviewOf(useSubviews.getState(), screen.workspaceId, screen.tab.place) } : null;

function fateNow(from: Screen, to: Screen): Fate {
  if (from.on === "settings") {
    if (to.on === "settings") {
      if (from.workspace !== to.workspace || from.section !== to.section || from.inside === null) return "stays";
      if (from.inside === to.inside) return to.path.length < from.path.length ? "gone" : "stays";
      return to.inside === null ? "gone" : "became";
    }
    // Closed, and nothing else was opened, or with the workspace they were of.
    return (behind && same(to, behind, nameNow)) || (from.workspace && !spaceOf(from.workspace)) ? "gone" : "stays";
  }
  if (from.on === "list" || to.on !== "page") return "stays";
  if (from.workspaceId !== to.workspaceId) return "stays";
  const mine = sidesOf(useTabs.getState(), from.workspaceId).middle.tabs;
  // Its own key. An older new tab may still be called what it became, and that one can be open.
  if (tookPlace(from.tab.key, to.tab.kind, mine.some((tab) => tab.key === "new"))) return "became";
  const key = nameNow(from.tab.key);
  if (key !== to.tab.key) {
    const there = mine.some((tab) => tab.key === key);
    // A new tab that is no longer there became the page now open, so the way does not keep it underneath.
    if (key === "new" && !there) return "became";
    return there ? "stays" : "gone";
  }
  if (!from.inside) return "stays";
  const view = viewOf(to)!.view;
  if (view.id === null || view.from === from.inside.id) return "gone";
  return view.visit === visit ? "became" : "stays";
}

function remember() {
  behind = pageNow();
  visit = viewOf(behind)?.view.visit ?? 0;
}

/** Whether there is somewhere to go back to. */
let arm = (_: boolean) => {};
function stand(to: Kept) {
  at = to;
  for (const step of looks.keys()) if (step >= to.way.length - 1) looks.delete(step);
  arm(to.way.length > 1);
}

function put(to: Kept, over: boolean) {
  stand(to);
  if (over && !ONE) window.history.pushState(to, "");
  else window.history.replaceState(to, "");
}

/** There may be fewer steps behind than were taken, for the browser keeps so many: then the screen is put on with none. */
const LATE = 700;
function travel(why: NonNullable<typeof going>, step: Step, way: Step[]) {
  going = why;
  const here = () => {
    if (going !== why) return;
    going = null;
    put({ i: at.i, way: way.with(-1, { ...step, at: at.i }), drawers: 0 }, false);
    if (why.to === "follow" || why.to === "first") return;
    land(step.screen);
  };
  if (ONE) return here();
  window.history.go(step.at - at.i);
  setTimeout(here, LATE);
}

/** What is under the one that went is on. */
function land(screen: Screen) {
  // What a notice opened on the way is what the person asked for last.
  if (!apart) {
    show(screen);
    remember();
  }
  clearSoon();
  if (apart) follow();
}

/** What is seen of a step of the way while the one in front goes from over it. */
const beneath = (way: readonly Step[], step: number, front: Screen) => {
  const { screen } = way[step]!;
  return under(screen, front, looks.get(step), () => same(screen, pageNow() ?? LIST, nameNow));
};

/** The history goes after what is on screen. */
function follow(given?: Fate, isDrawn = false) {
  const look = looked;
  looked = null;
  if (going || !matches(PHONE)) return;
  const screen = now();
  if (!screen) return;
  const { i, way } = at;
  const move = moveTo(way, screen, apart ? "apart" : (given ?? fateNow(top(), screen)), nameNow);
  apart = false;
  remember();
  // The same one, which may go by another name.
  if (!move) return put({ ...at, way: way.with(-1, { ...way.at(-1)!, screen }) }, false);
  if (move.to === "first") {
    if (!same(top(), screen, nameNow)) pass(top(), screen, "on", look, isDrawn);
    // The step that is right over the list is this one's: what the browser has of the list stays as it was.
    const step = { screen, at: way[1]!.at };
    const first = [way[0]!, step];
    if (step.at === i) return put({ i, way: first, drawers: 0 }, false);
    return travel({ to: "first", way: first }, step, first);
  }
  if (move.to !== "place") pass(top(), screen, move.to, look, isDrawn);
  if (move.to === "back") {
    return travel({ to: "follow", from: screen }, way[move.step]!, way.slice(0, move.step + 1));
  }
  if (move.to === "place") return put({ ...at, way: way.with(-1, { ...way.at(-1)!, screen }) }, false);
  // A drawer that closed by itself left its step: it is this one's.
  const over = at.drawers === 0 || drawersOpen() > 0;
  const next = over ? i + 1 : i;
  put({ i: next, way: [...way, { screen, at: next }], drawers: 0 }, over);
  keepLook(way.length - 1, look);
}

function keepLook(step: number, look: Copy | null) {
  if (!look) return;
  looks.set(step, look);
  const [oldest] = looks.keys();
  if (looks.size > LOOKS) looks.delete(oldest!);
}

let told = false;
/** Once whoever changes it is done: a page may be opened in more than one step. */
function tell() {
  // Nothing of what is said is drawn yet: that is how it was.
  if (!looked && !going && matches(PHONE)) {
    const screen = now();
    if (screen && !same(top(), screen, nameNow)) looked = lookOf(top(), screen);
  }
  if (told) return;
  told = true;
  const go = (isDrawn: boolean) => {
    if (!told) return;
    told = false;
    follow(undefined, isDrawn);
  };
  if (at.drawers === 0) return queueMicrotask(() => go(false));
  // What is pressed in a drawer opens a page before that has closed, and the page takes its step. Never seen before it moves.
  setTimeout(go, 0, true);
  requestAnimationFrame(() => go(true));
}

/** Puts a screen on, as it was left. */
function show(screen: Screen) {
  if (screen.on === "settings") {
    const here = now();
    // What it is come back to for has the keys, and the light.
    if (here && same(here, screen)) return;
    const { workspace, section, inside, path, errand } = screen;
    if (section === null) startPeek(true);
    else endPeek();
    if (workspace) activateWorkspace(workspace);
    const { path: was } = useInside.getState();
    if (was.join() !== path.join()) useInside.setState({ path: [...path] as Inside[], back: path.length < was.length });
    const from = useSettings.getState().inside;
    return useSettings.setState({ open: true, of: workspace ? "workspace" : "app", section, errand, inside, from: inside === null ? from : null });
  }
  closeSettings();
  if (screen.on === "list") return startPeek(true);
  activateWorkspace(screen.workspaceId);
  if (screen.tab.kind === "place") showInside(screen.workspaceId, screen.tab.place, screen.inside?.id ?? null, screen.inside?.within ?? null);
  const key = nameNow(screen.tab.key);
  const held = sidesOf(useTabs.getState(), screen.workspaceId).middle.tabs.find((tab) => tab.key === key);
  openTab(screen.workspaceId, held ?? screen.tab);
}

/** What was open there is no more, as a session that was deleted, or its workspace. */
const isGone = (screen: Screen) => {
  if (screen.on !== "page") return false;
  // Before they are read there is none.
  if (useWorkspaces.getState().list.length > 0 && !spaceOf(screen.workspaceId)) return true;
  if (screen.tab.kind !== "session") return false;
  const key = nameNow(screen.tab.key);
  return !sidesOf(useTabs.getState(), screen.workspaceId).middle.tabs.some((tab) => tab.key === key);
};

/** What is typed in a section of a workspace's settings and not saved. What is open inside it loses none of it. */
const typedIn = (screen: Screen | null) => screen?.on === "settings" && screen.workspace !== null && screen.section !== null && screen.inside === null && wouldLose();
const holds = () => viewOf(now())?.view.edit != null || typedIn(now());

/** What is typed there and not saved is asked about before it is left. */
function asks(): boolean {
  if (typedIn(now())) return !leaving(goBackScreen);
  const here = viewOf(now());
  if (!here?.view.edit) return false;
  goBack(here.workspaceId, here.place);
  return true;
}

/** Takes the one in front off what is under it, which is on once it is out: until then all is as it was, so nothing else is done while it moves. */
function lift(way: readonly Step[], step: number): Carried | null {
  clearNow();
  const held = carry(top(), beneath(way, step, top()));
  if (held) going = { to: "moving" };
  return held;
}
/** The one there is to go back to: what is gone since is not. */
const underTop = () => at.way.findLastIndex(({ screen }, step) => step < at.way.length - 1 && !isGone(screen));
function goTo(step: number) {
  // The keyboard goes with what it wrote in.
  (document.activeElement as HTMLElement | null)?.blur();
  travel({ to: "back" }, at.way[step]!, at.way.slice(0, step + 1));
}

/** Back to the screen under this one, as a swipe from the edge goes. */
export function goBackScreen() {
  const step = underTop();
  if (going || step < 0 || asks()) return;
  const held = lift(at.way, step);
  if (held) held.letGo(true, 0, () => goTo(step));
  else goTo(step);
}

/** The finger that takes it from the edge. */
const byFinger = {
  carry: () => (going || !matches(PHONE) || underTop() < 0 || drawersOpen() > 0 || useViewer.getState().open ? null : lift(at.way, underTop())),
  mayGo: () => !holds(),
  asks: () => void asks(),
  left: () => goTo(underTop()),
  stayed() {
    going = null;
    tell();
  },
};

/** By then one that was told to close has closed, unless it asked first. */
const ANSWERED = 100;
/** What opens over a screen is a step too: back closes it, and the screen stays. */
function stepIn() {
  const drawers = drawersOpen();
  if (!going && matches(PHONE) && drawers > at.drawers) put({ ...at, i: at.i + 1, drawers }, true);
}

function came(event: PopStateEvent) {
  const { state } = event;
  // While one was on its way out: the browser's own way back is done at once.
  const midway = going?.to === "moving";
  const was = midway ? null : going;
  going = null;
  if (midway) clearNow();
  if (!matches(PHONE)) return;
  const to = keptIn(state);
  if (was?.to === "ask") {
    asks();
    return stepIn();
  }
  if (!was && drawersOpen() > to.drawers) {
    stand(to);
    closeDrawer();
    return void setTimeout(stepIn, ANSWERED);
  }
  if (was?.to === "first") {
    put({ i: to.i, way: was.way, drawers: 0 }, false);
    return tell();
  }
  const from = top();
  const older = to.i < at.i;
  const screen = to.way.at(-1)!.screen;
  // Before those that are gone are let go of.
  const below = older && !was && !midway && !bySwipe(event) && !same(from, screen, nameNow) ? to.way.length - 1 : -1;
  const look = below < 0 ? undefined : looks.get(below);
  if (was?.to === "follow") {
    stand(to);
    const here = now();
    // Something else was opened since: it goes over what was come back to.
    if (here && was.from && !same(here, was.from, nameNow)) return follow("stays");
  } else {
    if (!same(from, screen, nameNow) && older && holds()) {
      going = { to: "ask" };
      return window.history.go(at.i - to.i);
    }
    stand(to);
    // The step of a drawer that closed by itself is no screen.
    if (older && same(from, screen, nameNow) && screen.on !== "list") return window.history.back();
  }
  if (isGone(screen)) return window.history.go(to.way.at(-2)!.at - to.i);
  const done = () => {
    going = null;
    land(screen);
    stepIn();
  };
  const held = below < 0 ? null : carry(from, under(screen, from, look, () => same(screen, pageNow() ?? LIST, nameNow)));
  if (held) {
    going = { to: "moving" };
    return held.letGo(true, 0, done);
  }
  const on = !was && !older && !midway && !bySwipe(event) && !same(from, screen, nameNow);
  const left = on ? lookOf(from, screen) : null;
  done();
  if (!on) return;
  keepLook(to.way.length - 2, left);
  pass(from, screen, "on", left, false);
}

/** A page loaded again is where it was. */
export function startWays() {
  arm = edges(byFinger);
  watchScrolls();
  if (matches(PHONE)) {
    put({ ...keptIn(window.history.state), drawers: 0 }, false);
    show(top());
    remember();
  }
  onMedia(PHONE, () => {
    // Turned into a window with room for its sidebar, or back.
    going = null;
    apart = false;
    clearNow();
    if (!matches(PHONE)) return closeOver();
    put(START, false);
    tell();
  });
  useTabs.subscribe((state, before) => {
    for (const [id, { middle }] of Object.entries(state.strips)) {
      const old = before.strips[id]?.middle;
      if (!old || old === middle) continue;
      for (const { key } of old.tabs) {
        const as = nameOf(key, old.tabs, middle.tabs, middle.active);
        if (as) names.set(key, as);
      }
      // Asked for again: it is not the tab that became a page.
      if (middle.tabs.some((tab) => tab.key === "new")) names.delete("new");
    }
    tell();
  });
  useSettings.subscribe((state, before) => {
    // They start from their sections, or from the one that was asked for.
    if (matches(PHONE) && !going && state.open && !(before.open && before.of === state.of)) {
      if (state.section === null) startPeek(true);
      else endPeek();
    }
    tell();
  });
  for (const store of [useSubviews, useFrame, useWorkspaces, useInside]) (store.subscribe as (heard: () => void) => void)(tell);
  onDrawer(stepIn);
  onNews(() => {
    if (!matches(PHONE)) return;
    apart = true;
    closeDrawers();
    // It may be on screen already, with something else under it.
    tell();
  });
  watchEdges();
  window.addEventListener("popstate", came);
}
