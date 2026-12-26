import { create } from "zustand";
import { isRunning } from "../lib/browser/downloads";
import { liveGuests, SWEEP_MS, sweep, touch, type Warm } from "../lib/browser/retention";
import { browserHost } from "../lib/host";
import { sameList } from "./arrange";
import { useDownloads } from "./browserDownloads";
import { liveOf, useLive, usePages, type SavedPage } from "./browserPages";
import { useSessions } from "./sessions";
import { useTabs, type Sides, type TabSide } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** Where a page's tab is. `shown`: it is the open one of a side of the workspace on screen. */
export type PagePlace = { workspaceId: string; side: TabSide; shown: boolean };

/** Every page's tab, by its page. One that has gone nowhere yet is left out: there is nothing to load. */
export function placesOf(strips: Record<string, Sides>, activeId: string | null, pages: Record<string, SavedPage>): Record<string, PagePlace> {
  const places: Record<string, PagePlace> = {};
  for (const [workspaceId, sides] of Object.entries(strips))
    for (const side of ["middle", "right"] as const)
      for (const tab of sides[side].tabs)
        if (tab.kind === "browser" && pages[tab.pageId]?.url) places[tab.pageId] = { workspaceId, side, shown: workspaceId === activeId && tab.key === sides[side].active };
  return places;
}

type Loaded = {
  /** The pages that are loaded, in an order that never changes: one that is moved in the document loads again. */
  ids: string[];
  places: Record<string, PagePlace>;
};

/** The pages that are loaded now. The rest are only their tabs, and load again when they are gone to. */
export const useLoaded = create<Loaded>()(() => ({ ids: [], places: {} }));

/** Why a page is kept whatever happens: it would lose what it is doing. */
export type Reason = "typed" | "playing" | "devtools" | "driven";
const reasons = new Map<string, Set<Reason>>();

let warm: Warm = new Map();
/** The pages on screen after the window went down, which one of them may have done: they are not loaded until the person asks. */
export const useWaiting = create<Record<string, true>>()(() => ({}));

function pinned(places: Record<string, PagePlace>): Set<string> {
  const running = new Set(useDownloads.getState().list.flatMap((info) => (isRunning(info) ? (info.webContentsId ?? []) : [])));
  const pages = usePages.getState();
  const live = useLive.getState();
  // A private page keeps nothing it could come back from.
  return new Set(
    Object.keys(places).filter((id) => reasons.get(id)?.size || (pages[id]?.private && warm.has(id)) || running.has(liveOf(live, id).contents ?? -1)),
  );
}

const shownIn = (places: Record<string, PagePlace>) => Object.keys(places).filter((id) => places[id]!.shown && !useWaiting.getState()[id]);

function settle() {
  const places = placesOf(useTabs.getState().strips, useWorkspaces.getState().activeId, usePages.getState());
  const before = useLoaded.getState();
  // Going to another tab and back is asking.
  if (Object.keys(useWaiting.getState()).some((id) => !places[id]?.shown))
    useWaiting.setState((waiting) => Object.fromEntries(Object.entries(waiting).filter(([id]) => places[id]?.shown)), true);
  const shown = shownIn(places);
  // A page that goes out of sight was in use until now.
  const used = [...shown, ...shownIn(before.places)].filter((id) => places[id]);
  warm = touch(new Map([...warm].filter(([id]) => places[id])), used, Date.now());
  for (const id of reasons.keys()) if (!places[id]) reasons.delete(id);
  const live = liveGuests({ warm, visible: null, pinned: pinned(places) });
  const ids = sameList(before.ids, [...live].filter((id) => places[id]).sort());
  if (ids === before.ids && JSON.stringify(places) === JSON.stringify(before.places)) return;
  useLoaded.setState({ ids, places });
}

/** Keeps a page loaded, for as long as that is so. */
export function pin(id: string, reason: Reason, on: boolean) {
  const held = reasons.get(id) ?? new Set();
  if (held.has(reason) === on) return;
  if (on) held.add(reason);
  else held.delete(reason);
  reasons.set(id, held);
  settle();
}

/** Loads a page that is not on screen, as one opened behind is. */
export function load(id: string) {
  warm = touch(warm, [id], Date.now());
  settle();
}

/** Loads one that waited for the person. */
export function loadAnyway(id: string) {
  useWaiting.setState(({ [id]: _, ...left }) => left, true);
  settle();
}

/** While the system is out of memory, the page nobody has used for longest goes to sleep, one each time. */
async function rest() {
  const { places } = useLoaded.getState();
  if (warm.size === 0) return;
  const pressure = (await browserHost()?.memoryPressure().catch(() => null)) ?? "normal";
  const { rows } = useSessions.getState();
  const atWork = new Set(Object.values(rows).flatMap((row) => (["starting", "working", "needs-input"].includes(row.status) ? [row.workspaceId] : [])));
  const next = sweep({
    warm,
    ids: new Set(Object.keys(places)),
    visible: null,
    pinned: new Set([...pinned(places), ...shownIn(places)]),
    busy: new Set(Object.keys(places).filter((id) => atWork.has(places[id]!.workspaceId))),
    pressure,
    now: Date.now(),
  });
  if (next === warm) return;
  warm = next;
  settle();
}

/** `careful`: the window went down soon after it opened, the last time. */
export function startLoaded(careful: boolean) {
  if (careful) {
    const places = placesOf(useTabs.getState().strips, useWorkspaces.getState().activeId, usePages.getState());
    useWaiting.setState(Object.fromEntries(shownIn(places).map((id) => [id, true as const])));
  }
  useTabs.subscribe((now, before) => {
    if (now.strips !== before.strips) settle();
  });
  useWorkspaces.subscribe((now, before) => {
    if (now.activeId !== before.activeId) settle();
  });
  usePages.subscribe((now, before) => {
    // Only where there was no address is there something new to load.
    if (Object.keys(now).some((id) => now[id]!.url && !before[id]?.url)) settle();
  });
  useDownloads.subscribe(settle);
  setInterval(() => void rest(), SWEEP_MS);
  settle();
}
