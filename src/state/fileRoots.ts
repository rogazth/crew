import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { envOf, envOfSession, onWorkspacesChanged, subscribeLinks, workspaceOn } from "../lib/client/registry";
import { rootOf } from "../lib/fileRoots";
import { useMachinesOf } from "./machines";
import { useSessions } from "./sessions";
import { activeTab, sidesOf, useTabs } from "./tabs";
import { treesKey, useTrees, useTreesOf } from "./worktrees";

/** A folder whose files are listed, on its machine. Empty: its machine has yet to make it. */
export type FileRoot = { envId: string; path: string };

type Fronts = {
  /** The chat each workspace had in front last: it stays while a file or another page takes its place. */
  chats: Record<string, string>;
  /** Another folder the person picked, until another chat is in front. */
  picks: Record<string, FileRoot & { chat: string | null }>;
};
const useFronts = create<Fronts>()(() => ({ chats: {}, picks: {} }));

/** A workspace's own folder on a machine. */
export function mainFolder(workspaceId: string, envId: string): string {
  const workspace = workspaceOn(workspaceId, envId);
  return workspace?.root || workspace?.path || "";
}

/** The folder whose files a workspace shows: its own, or the worktree the chat in front works in, unless the person picked another. */
export function fileRootOf(workspaceId: string): FileRoot {
  const { chats, picks } = useFronts.getState();
  const chat = chats[workspaceId] ?? null;
  const pick = picks[workspaceId];
  if (pick && pick.chat === chat) return { envId: pick.envId, path: pick.path };
  const row = chat ? useSessions.getState().rows[chat] : undefined;
  const envId = row ? envOfSession(row.id) : envOf(workspaceId);
  return { envId, path: row?.worktree || mainFolder(workspaceId, envId) };
}

export function pickRoot(workspaceId: string, root: FileRoot) {
  useFronts.setState(({ chats, picks }) => ({ picks: { ...picks, [workspaceId]: { ...root, chat: chats[workspaceId] ?? null } } }));
}

/**
 * Whether a root is the workspace's own folder around the one folder it works with: what is listed there is only that
 * folder, and the tree starts in it.
 */
function wrapsOne(workspaceId: string, { envId, path }: FileRoot): boolean {
  const repos = workspaceOn(workspaceId, envId)?.repos;
  return repos?.length === 1 && path === mainFolder(workspaceId, envId) && repos[0]!.path !== path;
}
export const useWrapsOne = (workspaceId: string, root: FileRoot): boolean => useSyncExternalStore(subscribe, () => wrapsOne(workspaceId, root));

function subscribe(hear: () => void): () => void {
  const stops = [useFronts.subscribe(hear), useSessions.subscribe((now, before) => now.rows !== before.rows && hear()), useTrees.subscribe(hear), subscribeLinks(hear), onWorkspacesChanged(hear)];
  return () => stops.forEach((stop) => stop());
}

export function useFileRoot(workspaceId: string): FileRoot {
  const said = useSyncExternalStore(subscribe, () => JSON.stringify(fileRootOf(workspaceId)));
  return JSON.parse(said) as FileRoot;
}

/** The folders of a machine whose files a workspace can show. */
function rootsOn(workspaceId: string, envId: string): string[] {
  const own = fileRootOf(workspaceId);
  const trees = useTrees.getState()[treesKey(workspaceId, envId)] ?? [];
  return [...(own.envId === envId ? [own.path] : []), mainFolder(workspaceId, envId), ...trees.map(({ path }) => path)].filter(Boolean);
}

/** The one a file is under, or null when it is in none. */
export const rootWith = (workspaceId: string, envId: string, path: string): string | null => rootOf(path, rootsOn(workspaceId, envId));
export const useRootWith = (workspaceId: string, envId: string, path: string): string | null => useSyncExternalStore(subscribe, () => rootWith(workspaceId, envId, path));

export type RootChoice = { id: string; name: string; off?: string | null };

/** The machines and the folders there are to choose from, on the machine that is shown. */
export function useRootChoices(workspaceId: string, { envId, path }: FileRoot): { machines: RootChoice[]; folders: RootChoice[] } {
  const machines = useMachinesOf(workspaceId);
  const trees = useTreesOf(workspaceId, envId) ?? [];
  const main = mainFolder(workspaceId, envId);
  const folders = [{ id: main, name: "Main folder" }, ...trees.filter((tree) => tree.path !== main).map((tree) => ({ id: tree.path, name: tree.name }))];
  // One a chat works in that is no worktree of this repository.
  if (!folders.some(({ id }) => id === path)) folders.push({ id: path, name: path.slice(path.lastIndexOf("/") + 1) || path });
  return { machines, folders };
}

/** Follows which chat is in front in each workspace. */
export function startFileRoots() {
  const follow = () => {
    const state = useTabs.getState();
    const { chats } = useFronts.getState();
    const next = { ...chats };
    let changed = false;
    for (const id of Object.keys(state.strips)) {
      const { middle, right } = sidesOf(state, id);
      const open = [activeTab(middle), activeTab(right)].flatMap((tab) => (tab.kind === "session" ? tab.sessionId : []));
      if (open.length === 0 || open.includes(next[id] ?? "")) continue;
      next[id] = open[0]!;
      changed = true;
    }
    if (changed) useFronts.setState({ chats: next });
  };
  follow();
  useTabs.subscribe((now, before) => {
    if (now.strips !== before.strips) follow();
  });
}
