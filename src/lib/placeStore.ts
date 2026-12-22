// What the app last learned about the workspaces and the checkouts under
// them, shared by whoever reads it: the sidebar's hooks publish every answer
// they get, and the chat's context row reads the same one, so a branch
// switched or a workspace renamed shows where it is used without a launch.
import { listWorkspaces, listWorktrees } from "./api";
import { onWorkspacesChanged } from "./client/registry";
import { fileKey, type FileKey } from "./fileKey";
import type { Workspace, Worktree } from "./types";

const trim = (path: string) => path.replace(/\/+$/, "");
/** Two machines can have the same path: every checkout goes by its machine and its path. */
const keyOf = (root: string, envId: string) => fileKey(envId, trim(root));

let workspaces: Workspace[] | null = null;
const trees = new Map<FileKey, Worktree | null>();
/** Which repository answered for a checkout, so a checkout it stops listing is told apart from one it never spoke for. */
const repoOf = new Map<FileKey, FileKey>();
const listeners = new Set<() => void>();
let version = 0;

function bump() {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribePlaces(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Changes whenever anything below does, for useSyncExternalStore. */
export const placesVersion = () => version;

export const workspacesKnown = () => workspaces;

/** The checkout at `root`: undefined until asked, null when it is not one git lists. */
export const treeKnown = (root: string, envId: string): Worktree | null | undefined => trees.get(keyOf(root, envId));

/** What the store holds, to tell an answer that changed something from one that repeats it. */
const held = () => JSON.stringify([workspaces, [...trees], [...repoOf]]);

export function publishWorkspaces(list: Workspace[]) {
  const was = held();
  workspaces = list;
  if (held() !== was) bump();
}

/** git's list for the repository at `root` on `envId`: every checkout in it becomes known, and one that is gone no longer is. */
export function publishWorktrees(root: string, list: Worktree[], envId: string) {
  const was = held();
  const wanted = keyOf(root, envId);
  const keys = new Set(list.map((tree) => keyOf(tree.path, envId)));
  keys.add(wanted);
  const group = [...keys].find((key) => repoOf.has(key)) ?? wanted;
  const repo = repoOf.get(group) ?? wanted;
  for (const [key, owner] of repoOf) if (owner === repo && !keys.has(key)) trees.set(key, null);
  for (const key of keys) repoOf.set(key, repo);
  for (const key of keys) trees.set(key, null);
  for (const tree of list) trees.set(keyOf(tree.path, envId), tree);
  // Every reader redraws on a bump: git saying again what it said is no news.
  if (held() !== was) bump();
}

/** Every checkout git lists for the repository `root` is in, the main one first; empty until git has answered. */
export function treesOf(root: string, envId: string): Worktree[] {
  const repo = repoOf.get(keyOf(root, envId));
  if (!repo) return [];
  const list: Worktree[] = [];
  for (const [key, owner] of repoOf) {
    const tree = owner === repo ? trees.get(key) : null;
    if (tree) list.push(tree);
  }
  return list.sort((a, b) => Number(b.main) - Number(a.main));
}

const treeLists = new Map<FileKey, { at: number; list: Worktree[] }>();

/**
 * `treesOf`, as one list that stays the same object until the repository's
 * checkouts change: what a reader subscribed to the store can return as its
 * snapshot, so a change to another repository does not redraw it.
 */
export function treesSnapshot(root: string, envId: string): readonly Worktree[] {
  const key = keyOf(root, envId);
  const kept = treeLists.get(key);
  if (kept?.at === version) return kept.list;
  const list = trim(root) ? treesOf(root, envId) : [];
  const same = kept && JSON.stringify(kept.list) === JSON.stringify(list);
  const entry = { at: version, list: same ? kept.list : list };
  treeLists.set(key, entry);
  return entry.list;
}

/** The branch the repository's main checkout is on, which is where its work lands: the real default, not a guess. */
export function mainBranchOf(root: string, envId: string): string | null {
  const repo = repoOf.get(keyOf(root, envId));
  if (!repo) return null;
  for (const [key, owner] of repoOf) {
    const tree = owner === repo ? trees.get(key) : null;
    if (tree?.main && tree.branch) return tree.branch;
  }
  return null;
}

const treesInFlight = new Map<FileKey, Promise<void>>();
let workspacesInFlight: Promise<void> | null = null;

/** Asks git for the repository at `root` and publishes the answer; one ask at a time per root, however many readers want it. */
export function readTrees(root: string, envId: string): Promise<void> {
  if (!trim(root)) return Promise.resolve();
  const key = keyOf(root, envId);
  const running = treesInFlight.get(key);
  if (running) return running;
  const ask = listWorktrees(trim(root), envId)
    .then(
      (list) => publishWorktrees(root, list, envId),
      () => {
        if (treeKnown(root, envId) === undefined) publishWorktrees(root, [], envId);
      },
    )
    .finally(() => void treesInFlight.delete(key));
  treesInFlight.set(key, ask);
  return ask;
}

/** Asks for the workspaces and publishes the answer; concurrent asks share one. */
export function readWorkspaces(): Promise<void> {
  if (workspacesInFlight) return workspacesInFlight;
  const ask = listWorkspaces()
    .then(publishWorkspaces, () => {
      if (workspacesKnown() === null) publishWorkspaces([]);
    })
    .finally(() => {
      workspacesInFlight = null;
    });
  workspacesInFlight = ask;
  return ask;
}

// The checkouts some reader shows, counted. The window coming back and a
// workspace changing are watched once for all of them, from the first watcher
// to the last, instead of once per reader.
const watchedRoots = new Map<FileKey, { root: string; envId: string; readers: number }>();
let watchers = 0;
let stopWatching: (() => void) | null = null;

function startWatching() {
  const onFocus = () => {
    for (const { root, envId } of watchedRoots.values()) void readTrees(root, envId);
  };
  window.addEventListener("focus", onFocus);
  const offWorkspaces = onWorkspacesChanged(() => void readWorkspaces());
  stopWatching = () => {
    window.removeEventListener("focus", onFocus);
    offWorkspaces();
  };
}

/** Keeps the places fresh while a reader shows them: `root` is re-read when the window gets focus, workspaces when they change. */
export function watchPlaces(root: string | null, envId: string): () => void {
  const key = root ? keyOf(root, envId) : null;
  if (root && key) watchedRoots.set(key, { root: trim(root), envId, readers: (watchedRoots.get(key)?.readers ?? 0) + 1 });
  watchers += 1;
  if (watchers === 1) startWatching();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const watched = key ? watchedRoots.get(key) : undefined;
    if (key && watched) {
      if (watched.readers <= 1) watchedRoots.delete(key);
      else watchedRoots.set(key, { ...watched, readers: watched.readers - 1 });
    }
    watchers -= 1;
    if (watchers === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}
