import { create } from "zustand";
import { fileTab, holdClosing, keepTab, selectTab, sideOf, sidesOf, useTabs, type CloseAct, type Sides, type Tab, type TabSide } from "./tabs";
import { openAside } from "./tabsBehind";
import { useWorkspaces } from "./workspaces";

type FileEdits = {
  /** The files with something written and not saved. What it is, their own page knows (state/fileWritten.ts): this is what the window has to know without it. */
  unsaved: Record<string, true>;
  /** Those the person closed in a workspace, all at one time, and that wait for them to say what happens to each. */
  asking: { workspaceId: string; keys: readonly string[] } | null;
};

/** By file. What is written goes only when the person says so of that very text, or once it is on the disk. */
export const useFileEdits = create<FileEdits>()(() => ({ unsaved: {}, asking: null }));

export const isUnsaved = (key: string): boolean => useFileEdits.getState().unsaved[key] === true;
export const isAsking = ({ asking }: FileEdits, workspaceId: string, key: string): boolean => asking?.workspaceId === workspaceId && asking.keys.includes(key);

/** Without the question of one that has nothing to ask any more. */
const askedLess = ({ asking }: FileEdits, key: string): FileEdits["asking"] => {
  if (!asking?.keys.includes(key)) return asking;
  const keys = asking.keys.filter((held) => held !== key);
  return keys.length > 0 ? { ...asking, keys } : null;
};

const without = <Held>(all: Record<string, Held>, key: string) => Object.fromEntries(Object.entries(all).filter(([held]) => held !== key));
const tabOf = (key: string) => `file:${key}`;

export function setUnsaved(key: string, is: boolean) {
  if (isUnsaved(key) === is) return;
  useFileEdits.setState((state) => (is ? { unsaved: { ...state.unsaved, [key]: true } } : { unsaved: without(state.unsaved, key), asking: askedLess(state, key) }));
  if (is) keepTab(tabOf(key));
}

/** They stay, with those that were to be asked about next. */
export const stopAskingFiles = () => useFileEdits.setState({ asking: null });

/** The person writes in it: it is one of theirs, and what was asked was of another text. */
export function typedIn(key: string) {
  keepTab(tabOf(key));
  if (useFileEdits.getState().asking?.keys.includes(key)) stopAskingFiles();
}

const tabsIn = ({ middle, right }: Sides): Tab[] => [...middle.tabs, ...right.tabs];
const keyIn = (tab: Tab): string | null => (tab.kind === "file" ? tab.key.slice("file:".length) : null);
const filesIn = (sides: Sides | undefined): string[] => (sides ? tabsIn(sides).flatMap((tab) => keyIn(tab) ?? []) : []);
const openIn = (strips: Record<string, Sides>) => new Set(Object.values(strips).flatMap(filesIn));

/** Whether the person can still get to it, from another workspace there is. */
const isElsewhere = (workspaceId: string, key: string) => useWorkspaces.getState().list.some(({ id }) => id !== workspaceId && filesIn(useTabs.getState().strips[id]).includes(key));

/** Those that the person said may go, until their tab does. */
const letGo = new Set<string>();
let lastAct: CloseAct | null = null;

/** One with something unsaved asks first, in its own page, and those closed with it ask after it. Closed again while it asks, it goes, and that with it. */
function hold(workspaceId: string, side: TabSide, tab: Tab, act: CloseAct): boolean {
  const key = keyIn(tab);
  if (!key || !isUnsaved(key) || isElsewhere(workspaceId, key)) return false;
  const state = useFileEdits.getState();
  if (act.answers && isAsking(state, workspaceId, key)) {
    letGo.add(key);
    return false;
  }
  const along = act === lastAct && state.asking;
  lastAct = act;
  useFileEdits.setState({ asking: { workspaceId, keys: along ? [...along.keys, key] : [key] } });
  if (!along) selectTab(workspaceId, side, tab.key);
  return true;
}

/** Goes to the next one of those that were closed together. */
function askNext() {
  const { asking } = useFileEdits.getState();
  const next = asking && tabOf(asking.keys[0]!);
  const side = next && sideOf(sidesOf(useTabs.getState(), asking.workspaceId), next);
  if (side) selectTab(asking.workspaceId, side, next);
}

/** What goes with a workspace: the files with something unsaved that are open in no other. */
export const unsavedOnlyIn = (workspaceId: string): string[] => filesIn(useTabs.getState().strips[workspaceId]).filter((key) => isUnsaved(key) && !isElsewhere(workspaceId, key));

/** A workspace is no more, and the person let go of these along with it. */
export function closeWorkspaceTabs(workspaceId: string, keys: readonly string[]) {
  for (const key of keys) letGo.add(key);
  useTabs.setState(({ strips }) => ({ strips: without(strips, workspaceId) }));
}

const closed = new Set<(key: string) => void>();
/** Hears of the files that no tab has any more. */
export function onFileClosed(hear: (key: string) => void) {
  closed.add(hear);
}

/** Their words, wherever they are kept. Loaded when first asked for. */
const shelfOf = () => import("./fileWritten").then(({ written }) => written);

function follow(now: Record<string, Sides>, before: Record<string, Sides>) {
  // One with something written never passes, in any workspace: the next file would take its place, and the words with it.
  for (const tab of Object.values(now).flatMap(tabsIn)) if (tab.kind === "file" && tab.passing && isUnsaved(keyIn(tab)!)) keepTab(tab.key);

  const open = openIn(now);
  const said = [...letGo];
  letGo.clear();
  for (const key of new Set([...said, ...[...openIn(before)].filter((held) => !open.has(held))])) {
    // Gone any other way, its words stay for whoever opens it again.
    if (said.includes(key)) {
      setUnsaved(key, false);
      void shelfOf().then((written) => written.drop(key)).catch(() => {});
    }
    for (const hear of closed) hear(key);
  }
  if (said.length > 0) askNext();
}

/** What an earlier window left written. One whose tab was lost gets it back, last on the right side. */
async function recall() {
  const written = await shelfOf();
  const keys = await written.keys();
  for (const key of keys) setUnsaved(key, true);
  const open = openIn(useTabs.getState().strips);
  const lost = (await Promise.all(keys.filter((key) => !open.has(key)).map((key) => written.get(key)))).flatMap((held) => held?.at ?? []);
  if (lost.length === 0) return;
  const { activeId } = await new Promise<{ activeId: string | null }>((done) => {
    if (useWorkspaces.getState().activeId) return done(useWorkspaces.getState());
    const stop = useWorkspaces.subscribe((state) => {
      if (!state.activeId) return;
      stop();
      done(state);
    });
  });
  for (const at of lost) {
    const tab = fileTab(at);
    if (!openIn(useTabs.getState().strips).has(keyIn(tab)!)) openAside(activeId!, tab);
  }
}

export function startFileEdits() {
  holdClosing(hold);
  useTabs.subscribe((now, before) => {
    if (now.strips !== before.strips) follow(now.strips, before.strips);
  });
  recall().catch((failure: unknown) => console.warn("files: what was kept is not known", failure));
}
