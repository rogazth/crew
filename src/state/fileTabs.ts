import { create } from "zustand";
import { workspaceOn } from "../lib/client/registry";
import { fileKey, type FilePlace } from "../lib/filePlace";
import { asListed } from "../lib/fileRoots";
import { filesTab, fileTab, keepTab, openTab, sideOf, sidesOf, useTabs, type TabSide } from "./tabs";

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

export const doneAiming = (key: string) => useFileTabs.setState(({ aims: { [key]: _, ...aims } }) => ({ aims }));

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
