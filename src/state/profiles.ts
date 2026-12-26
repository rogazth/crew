import { create } from "zustand";
import type { Sort } from "../lib/library";
import { toField } from "./fieldFocus";
import { useFrame } from "./frame";
import { TIGHT, useMedia } from "./media";
import { openTab, placeTab, profileTab, sessionTab, sideOf, sidesOf, useTabs, type Place, type TabSide } from "./tabs";

/** What of a bot's profile is open: all of it, one of its parts whole, or a file. */
export type View = { at: "all" } | { at: "memory" } | { at: "library" } | { at: "file"; id: string };

/** What is being written over something it remembers, or as something new (null). */
export type Writing = { id: string | null; text: string };

export type Profile = {
  view: View;
  /** The views it came from, the last at the end. */
  way: readonly View[];
  query: string;
  sort: Sort;
  writing: Writing | null;
};

const ALL: Profile = { view: { at: "all" }, way: [], query: "", sort: "all", writing: null };

/** By bot. Coming back to its tab finds it as it was left; closing the tab ends it. */
export const useProfiles = create<Record<string, Profile>>()(() => ({}));

export const profileOf = (state: Record<string, Profile>, sessionId: string): Profile => state[sessionId] ?? ALL;
export const changeProfile = (sessionId: string, change: Partial<Profile>) => useProfiles.setState((state) => ({ [sessionId]: { ...profileOf(state, sessionId), ...change } }));

/** How far down each view was, to come back to it there. */
const downs = new Map<string, number>();
const downKey = (sessionId: string, view: View) => `${sessionId} ${JSON.stringify(view)}`;
export const keepDown = (sessionId: string, view: View, down: number) => void downs.set(downKey(sessionId, view), down);
export const downOf = (sessionId: string, view: View): number => downs.get(downKey(sessionId, view)) ?? 0;

export function goIn(sessionId: string, view: View) {
  const { view: from, way } = profileOf(useProfiles.getState(), sessionId);
  downs.delete(downKey(sessionId, view));
  changeProfile(sessionId, { view, way: [...way, from], query: view.at === "file" ? profileOf(useProfiles.getState(), sessionId).query : "", ...(view.at !== "file" && { sort: "all" }) });
}

export function goOut(sessionId: string) {
  const { view, way } = profileOf(useProfiles.getState(), sessionId);
  if (view.at === "all") return;
  changeProfile(sessionId, { view: way.at(-1) ?? ALL.view, way: way.slice(0, -1), ...(view.at !== "file" && { query: "", sort: "all" }) });
}

const other = (side: TabSide): TabSide => (side === "middle" ? "right" : "middle");
const sideWith = (workspaceId: string, key: string) => sideOf(sidesOf(useTabs.getState(), workspaceId), key);

/** Opens a bot's profile, or goes to it: beside its chat when that is on screen. */
export function openProfile(workspaceId: string, sessionId: string, side?: TabSide) {
  const chat = sessionTab(sessionId).key;
  const at = sideWith(workspaceId, chat);
  const seen = at && sidesOf(useTabs.getState(), workspaceId)[at].active === chat;
  openTab(workspaceId, profileTab(sessionId), side ?? (seen ? other(at) : "middle"));
}

/** Whether a bot's profile is on screen, on either side. */
export function useProfileShows(workspaceId: string, sessionId: string): boolean {
  const { key } = profileTab(sessionId);
  const at = useTabs((state) => {
    const sides = sidesOf(state, workspaceId);
    const side = sideOf(sides, key);
    return side && sides[side].active === key ? side : null;
  });
  const tight = useMedia(TIGHT);
  const right = useFrame(({ panel, panelOver }) => (tight ? panelOver : panel));
  return at === "middle" || (at === "right" && right);
}

/** Goes to the bot's chat, with the keys in its field. It opens beside its profile. */
export function talkTo(workspaceId: string, sessionId: string) {
  const at = sideWith(workspaceId, profileTab(sessionId).key);
  openTab(workspaceId, sessionTab(sessionId), at && other(at));
  toField(sessionId);
}

/** Opens a place over the profile, on its side: the chat stays where it is. */
export const openOver = (workspaceId: string, sessionId: string, place: Place) => openTab(workspaceId, placeTab(place), sideWith(workspaceId, profileTab(sessionId).key));

/** A profile whose tab closed starts over the next time. */
export function startProfiles() {
  useTabs.subscribe((now, before) => {
    if (now.strips === before.strips) return;
    const open = new Set(Object.values(now.strips).flatMap(({ middle, right }) => [...middle.tabs, ...right.tabs].flatMap((tab) => (tab.kind === "profile" ? tab.sessionId : []))));
    const held = useProfiles.getState();
    if (Object.keys(held).every((id) => open.has(id))) return;
    useProfiles.setState(Object.fromEntries(Object.entries(held).filter(([id]) => open.has(id))), true);
    for (const key of downs.keys()) if (!open.has(key.split(" ", 1)[0]!)) downs.delete(key);
  });
}
