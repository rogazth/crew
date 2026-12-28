import { sectionOf } from "../../features/settings/sections";
import { useInside, type Inside } from "../../features/workspace/pages/inside";
import { leaving, wouldLose } from "../../features/workspace/settings/edit";
import { sectionIn } from "../../features/workspace/settings/sections";
import { closeDrawer, drawersOpen, onDrawer } from "../../kit/drawers";
import { matches, onMedia, PHONE } from "../../lib/media";
import { closeOver, endPeek, startPeek, useFrame } from "../../state/frame";
import { closeSettings, useSettings } from "../../state/settings";
import { goBack, showInside, subviewOf, useSubviews } from "../../state/subviews";
import { activeTab, openTab, sidesOf, useTabs } from "../../state/tabs";
import { activateWorkspace, useWorkspaces } from "../../state/workspaces";
import { atOnce, bySwipe, pass, watchEdges } from "./pass";
import { fateOf, LIST, moveTo, same, type Fate, type Screen, type Step } from "./stack";

/**
 * The screens of a phone, one over the other: the list, what is opened from it, and what is opened from that. What is open is said by the same
 * state as in the desktop's window, which any part changes as it always did: this follows it, with a step of the browser's history for each
 * screen, so the button, the swipe from the edge and the phone's own way back are all one.
 */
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
/** The history was told to go somewhere, which it does later: `follow` what is on screen already, from what it was then; `ask` first, back where it was. */
let going: { to: "follow"; from: Screen | null } | { to: "ask" } | { to: "back" } | null = null;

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
  const workspace = of === "app" ? null : ((screen.on === "settings" && screen.workspace) || useWorkspaces.getState().activeId);
  if (of === "workspace" && !workspace) return null;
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
  const key = nameNow(from.tab.key);
  if (from.workspaceId !== to.workspaceId) return "stays";
  if (key !== to.tab.key) return key === "new" || sidesOf(useTabs.getState(), from.workspaceId).middle.tabs.some((tab) => tab.key === key) ? "stays" : "gone";
  if (!from.inside) return "stays";
  const view = viewOf(to)!.view;
  if (view.id === null || view.from === from.inside.id) return "gone";
  return view.visit === visit ? "became" : "stays";
}

function remember() {
  behind = pageNow();
  visit = viewOf(behind)?.view.visit ?? 0;
}

function put(to: Kept, over: boolean) {
  at = to;
  if (over) window.history.pushState(to, "");
  else window.history.replaceState(to, "");
}

/** There may be fewer steps behind than were taken, for the browser keeps so many: then the screen is put on with none. */
const LATE = 700;
function travel(why: NonNullable<typeof going>, step: Step, way: Step[]) {
  going = why;
  window.history.go(step.at - at.i);
  setTimeout(() => {
    if (going !== why) return;
    going = null;
    put({ i: at.i, way: way.with(-1, { ...step, at: at.i }), drawers: 0 }, false);
    show(step.screen);
    remember();
  }, LATE);
}

/** The history goes after what is on screen. */
function follow(given?: Fate) {
  if (going || !matches(PHONE)) return;
  const screen = now();
  if (!screen) return;
  const { i, way } = at;
  const move = moveTo(way, screen, given ?? fateNow(top(), screen), nameNow);
  remember();
  // The same one, which may go by another name.
  if (!move) return put({ ...at, way: way.with(-1, { ...way.at(-1)!, screen }) }, false);
  // One that came out of a drawer was seen as that went down.
  if (move.to === "on" && (at.drawers === 0 || top().on !== "page")) pass(top(), screen, "on");
  if (move.to === "back") {
    pass(top(), screen, "back");
    return travel({ to: "follow", from: screen }, way[move.step]!, way.slice(0, move.step + 1));
  }
  if (move.to === "place") return put({ ...at, way: way.with(-1, { ...way.at(-1)!, screen }) }, false);
  // A drawer that closed by itself left its step: it is this one's.
  const over = at.drawers === 0 || drawersOpen() > 0;
  const next = over ? i + 1 : i;
  put({ i: next, way: [...way, { screen, at: next }], drawers: 0 }, over);
}

let told = false;
/** Once whoever changes it is done: a page may be opened in more than one step. */
function tell() {
  if (told) return;
  told = true;
  const go = () => {
    told = false;
    follow();
  };
  // What is pressed in a drawer opens a page before that has closed, and the page takes its step.
  if (at.drawers > 0) setTimeout(go);
  else queueMicrotask(go);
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

/** Back to the screen under this one, as a swipe from the edge goes. */
export function goBackScreen() {
  const under = at.way.at(-2);
  if (going || !under || asks()) return;
  travel({ to: "back" }, under, at.way.slice(0, -1));
}

/** By then one that was told to close has closed, unless it asked first. */
const ANSWERED = 100;
/** What opens over a screen is a step too: back closes it, and the screen stays. */
function stepIn() {
  const drawers = drawersOpen();
  if (!going && matches(PHONE) && drawers > at.drawers) put({ ...at, i: at.i + 1, drawers }, true);
}

function came(event: PopStateEvent) {
  const { state } = event;
  const was = going;
  going = null;
  if (!matches(PHONE)) return;
  const to = keptIn(state);
  if (was?.to === "ask") {
    asks();
    return stepIn();
  }
  if (!was && drawersOpen() > to.drawers) {
    at = to;
    closeDrawer();
    return void setTimeout(stepIn, ANSWERED);
  }
  const from = top();
  const older = to.i < at.i;
  const screen = to.way.at(-1)!.screen;
  if (was?.to === "follow") {
    at = to;
    const here = now();
    // Something else was opened since: it goes over what was come back to.
    if (here && was.from && !same(here, was.from, nameNow)) return follow("stays");
  } else {
    if (!same(from, screen, nameNow) && older && holds()) {
      going = { to: "ask" };
      return window.history.go(at.i - to.i);
    }
    at = to;
    // The step of a drawer that closed by itself is no screen.
    if (older && same(from, screen, nameNow) && screen.on !== "list") return window.history.back();
  }
  if (isGone(screen)) return window.history.go(to.way.at(-2)!.at - to.i);
  if (!was && bySwipe(event)) atOnce();
  else if (was?.to !== "follow" && !same(from, screen, nameNow)) pass(from, screen, older ? "back" : "on");
  show(screen);
  remember();
  stepIn();
}

/** A page loaded again is where it was. */
export function startWays() {
  if (matches(PHONE)) {
    put({ ...keptIn(window.history.state), drawers: 0 }, false);
    show(top());
    remember();
  }
  onMedia(PHONE, () => {
    // Turned into a window with room for its sidebar, or back.
    if (!matches(PHONE)) return closeOver();
    put(START, false);
    tell();
  });
  useTabs.subscribe((state, before) => {
    for (const [id, { middle }] of Object.entries(state.strips)) {
      const old = before.strips[id]?.middle;
      if (!old || old === middle) continue;
      for (const { key } of old.tabs) {
        const { as } = fateOf(key, old.tabs, middle.tabs);
        if (as) names.set(key, as);
      }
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
  watchEdges();
  window.addEventListener("popstate", came);
}
