import { create } from "zustand";
import { workspaceOn } from "../lib/client/registry";
import { fileKey, isWithin, type FilePlace } from "../lib/filePlace";
import { asListed } from "../lib/fileRoots";
import { filesTab, fileTab, keepTab, moveTab, openTab, sideOf, sidesOf, useTabs, type TabSide, type Strip } from "./tabs";

/** Where in a file the person asked to go. `nth`: which time, so that the same line can be asked for again. */
export type Aim = { line: number; column?: number | undefined; nth: number };

type FileTabs = {
  /** By file, until its page goes there. */
  aims: Record<string, Aim>;
  /** What each workspace's files were asked to do: to show a folder, or to look for something. */
  asks: Record<string, { nth: number; folder: FilePlace | null }>;
};
export const useFileTabs = create<FileTabs>()(() => ({ aims: {}, asks: {} }));

let asked = 0;

export type FileAsk = FilePlace & {
  line?: number | undefined;
  column?: number | undefined;
  /** Where it opens when it is open nowhere. */
  side?: TabSide;
  /** To stay: otherwise the next file takes its place. */
  keep?: boolean;
};

/** Opens a file of a machine, or goes to where it is open, and to a line of it. */
export function openFile(workspaceId: string, { envId, path: said, line, column, side = "right", keep = false }: FileAsk) {
  const workspace = workspaceOn(workspaceId, envId);
  const path = asListed(said, workspace?.root ?? "", workspace?.repos ?? []);
  const key = fileKey({ envId, path });
  if (line !== undefined) useFileTabs.setState(({ aims }) => ({ aims: { ...aims, [key]: { line, column, nth: ++asked } } }));
  const tab = fileTab({ envId, path }, !keep);
  openTab(workspaceId, tab, side);
  if (keep) keepTab(tab.key);
}

/** Opens a file on that side. One that is open on the other goes over as it is: opened first, it would take the place of what it was asked from. */
export function openFileOn(workspaceId: string, { envId, path }: FilePlace, side: TabSide, keep = false) {
  const { key } = fileTab({ envId, path });
  const at = sideOf(sidesOf(useTabs.getState(), workspaceId), key);
  if (at && at !== side) moveTab(workspaceId, key, side);
  else openFile(workspaceId, { envId, path, side, keep });
}

export const doneAiming = (key: string) => useFileTabs.setState(({ aims: { [key]: _, ...aims } }) => ({ aims }));

/** A file, or the folder it is in, is somewhere else now: its tabs follow it, in every workspace. */
export function movedTabs(envId: string, from: string, to: string) {
  const follow = (path: string) => (path === from ? to : isWithin(from, path) ? to + path.slice(from.length) : null);
  useTabs.setState(({ strips }) => {
    let any = false;
    const strip = (held: Strip): Strip => {
      const went = new Map(held.tabs.flatMap((tab) => (tab.kind === "file" && tab.envId === envId && follow(tab.path) !== null ? [[tab.key, fileTab({ envId, path: follow(tab.path)! }, tab.passing)] as const] : [])));
      if (went.size === 0) return held;
      any = true;
      const key = (one: string) => went.get(one)?.key ?? one;
      return { ...held, tabs: held.tabs.map((tab) => went.get(tab.key) ?? tab), active: key(held.active), ...(held.trail && { trail: held.trail.map(key) }) };
    };
    const next = Object.fromEntries(Object.entries(strips).map(([id, { middle, right }]) => [id, { middle: strip(middle), right: strip(right) }]));
    return any ? { strips: next } : {};
  });
}

let load: (() => void) | null = null;
/** Who loads the page of a file. */
export const loadsFiles = (how: () => void) => void (load = how);
/** One may be opened next: its page is had before it is asked for. */
export const fileMayOpen = () => load?.();

/** The side that is beside a chat that is on screen. */
export function besideChat(workspaceId: string, sessionId: string): TabSide {
  const sides = sidesOf(useTabs.getState(), workspaceId);
  const key = `session:${sessionId}`;
  return sideOf(sides, key) === "right" && sides.right.active === key ? "middle" : "right";
}

/** Opens the workspace's files, or goes to them, with the keys in their field; or shows one of its folders. */
export function openFiles(workspaceId: string, { side = "right", folder = null }: { side?: TabSide; folder?: FilePlace | null } = {}) {
  useFileTabs.setState(({ asks }) => ({ asks: { ...asks, [workspaceId]: { nth: ++asked, folder } } }));
  openTab(workspaceId, filesTab(), side);
}
export const doneAsking = (workspaceId: string) => useFileTabs.setState(({ asks: { [workspaceId]: _, ...asks } }) => ({ asks }));
