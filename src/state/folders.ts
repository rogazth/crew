import { create } from "zustand";
import { persist } from "./persist";
import { client } from "../lib/client";
import { fileKey, foldersTo } from "../lib/filePlace";
import { problemOf, type FileProblem } from "../lib/fileProblem";
import { sameEntries, type Listed, type Opened } from "../lib/fileTree";
import type { FolderEntry } from "../lib/protocol";
import type { FileRoot } from "./fileRoots";

/** The folders of a root that were read, which are open, and the row the keys are on. */
export type Folders = {
  listed: Listed;
  opened: Opened;
  at: string | null;
  problem: FileProblem | null;
  /** Counts the times a row was asked to be in sight, from outside the tree. */
  shown: number;
};
const NONE: Folders = { listed: {}, opened: {}, at: null, problem: null, shown: 0 };

/** By root. A tree is as it was left when its tab, its chat or the window is back. */
export const useFolders = create<Record<string, Folders>>()(
  persist((): Record<string, Folders> => ({}), {
    name: "crew:folders",
    version: 1,
    // What is in them is read again.
    partialize: (state) => Object.fromEntries(Object.entries(state).flatMap(([key, { opened, at }]) => (Object.keys(opened).length > 0 ? [[key, { ...NONE, opened, at }]] : []))),
  }),
);
export const foldersIn = (state: Record<string, Folders>, root: FileRoot): Folders => state[fileKey(root)] ?? NONE;

/** How far down each tree was. */
const downs = new Map<string, number>();
export const downIn = (root: FileRoot): number => downs.get(fileKey(root)) ?? 0;
export const keepDownIn = (root: FileRoot, down: number) => void downs.set(fileKey(root), down);

function change(root: FileRoot, to: (held: Folders) => Partial<Folders>) {
  useFolders.setState((state) => {
    const held = foldersIn(state, root);
    return { [fileKey(root)]: { ...held, ...to(held) } };
  });
}
const now = (root: FileRoot) => foldersIn(useFolders.getState(), root);

const reading = new Map<string, Promise<void>>();

/** Reads a folder again. What is as it was is not drawn again, and one that is gone closes. */
function read(root: FileRoot, path: string): Promise<void> {
  const key = `${fileKey(root)}\0${path}`;
  const going = reading.get(key);
  if (going) return going;
  const done = client
    .request<FolderEntry[]>("list_folder", { path }, root.envId)
    .then(
      (entries) => {
        const { listed, problem } = now(root);
        const same = sameEntries(listed[path], entries);
        // Nothing to choose from: a workspace with one repository starts in it.
        const only = path === root.path && !listed[path] && entries.length === 1 && entries[0]!.dir ? entries[0]!.path : null;
        if (!same || problem) change(root, () => ({ problem: null, ...(!same && { listed: { ...listed, [path]: entries } }) }));
        if (only) openFolder(root, only, true);
      },
      (failure: unknown) => {
        const problem = problemOf(failure);
        // Its machine is off: what was read is still what there is to show.
        if (path === root.path) return change(root, ({ listed }) => (listed[path] && problem.is === "away" ? {} : { problem }));
        if (problem.is === "away") return;
        change(root, ({ listed: { [path]: _, ...listed }, opened: { [path]: __, ...opened } }) => ({ listed, opened }));
      },
    )
    .finally(() => reading.delete(key));
  reading.set(key, done);
  return done;
}

/** Reads a folder now, whether it is open or not. */
export const readFolder = (root: FileRoot, path: string): Promise<void> => read(root, path);

export function openFolder(root: FileRoot, path: string, open: boolean) {
  change(root, ({ opened: { [path]: _, ...opened } }) => ({ opened: open ? { ...opened, [path]: true as const } : opened }));
  // Also when it was read before: agents write all the time.
  if (open) void read(root, path);
}

export const goToRow = (root: FileRoot, at: string | null) => change(root, () => ({ at }));

/** Reads again what shows: the root, and each folder that is open and in sight. */
export async function readShown(root: FileRoot) {
  if (!root.path) return;
  const walk = async (folder: string): Promise<void> => {
    await read(root, folder);
    const { listed, opened } = now(root);
    await Promise.all((listed[folder] ?? []).map(({ dir, path }) => (dir && opened[path] ? walk(path) : undefined)));
  };
  await walk(root.path);
}

/** Opens the folders down to `path`, and brings it in sight with the keys on it. A folder opens too. */
export async function showInTree(root: FileRoot, path: string, folder: boolean) {
  const way = [...foldersTo(root.path, path), ...(folder && path !== root.path ? [path] : [])];
  change(root, ({ opened }) => ({ opened: { ...opened, ...Object.fromEntries(way.map((one) => [one, true as const])) }, at: path === root.path ? null : path }));
  for (const one of [root.path, ...way]) if (!now(root).listed[one]) await read(root, one);
  change(root, ({ shown }) => ({ shown: shown + 1 }));
}
