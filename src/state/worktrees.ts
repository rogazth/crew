import { useEffect } from "react";
import { create } from "zustand";
import { client } from "../lib/client";
import { onConnected, workspaceOn } from "../lib/client/registry";
import { treesIn, type Tree } from "../lib/newSession";
import type { WorktreesChanged } from "../lib/protocol";
import type { Worktree } from "../lib/types";

/** The worktrees of each workspace, by machine; null for one with no repository, and missing until its machine says. */
export const useTrees = create<Record<string, Tree[] | null>>()(() => ({}));
export const treesKey = (workspaceId: string, envId: string) => `${envId}\0${workspaceId}`;

/** The folder its branches come from. An older crewd says no more than the workspace's own. */
function baseOf(workspaceId: string, envId: string): string | null {
  const workspace = workspaceOn(workspaceId, envId);
  return (workspace?.branchBase ? workspace.branchBase.path : workspace?.path) || null;
}

let listening = false;
/** Git makes and removes them outside Crew too: crewd says when. */
function listen() {
  if (listening) return;
  listening = true;
  const reread = (env: string, path?: string) => {
    // What is on its way may be from before the change.
    for (const key of asked.keys()) if (path === undefined ? key.startsWith(`${env}\0`) : key === `${env}\0${path}`) asked.delete(key);
    for (const key of Object.keys(useTrees.getState())) {
      const [envId, workspaceId] = key.split("\0") as [string, string];
      if (envId === env && (path === undefined || baseOf(workspaceId, envId) === path)) void readTrees(workspaceId, envId);
    }
  };
  client.on("worktrees-changed", (payload, env) => reread(env, (payload as WorktreesChanged).path));
  onConnected((env) => reread(env));
}

/** The lists on their way, by machine and folder: two that ask for one at once are one. */
const asked = new Map<string, Promise<Worktree[] | null>>();

function listOf(path: string, envId: string): Promise<Worktree[] | null> {
  const key = `${envId}\0${path}`;
  const before = asked.get(key);
  if (before) return before;
  const ask: Promise<Worktree[] | null> = client
    .request<Worktree[]>("worktree_list", { path }, envId)
    .catch(() => null)
    .finally(() => {
      if (asked.get(key) === ask) asked.delete(key);
    });
  asked.set(key, ask);
  return ask;
}

export async function readTrees(workspaceId: string, envId: string) {
  listen();
  const path = baseOf(workspaceId, envId);
  const listed = path ? await listOf(path, envId) : [];
  if (!listed) return;
  const trees = treesIn(listed);
  const key = treesKey(workspaceId, envId);
  if (JSON.stringify(useTrees.getState()[key]) !== JSON.stringify(trees)) useTrees.setState({ [key]: trees });
}

/** The worktrees of a workspace on a machine, read again each time they are looked at. */
export function useTreesOf(workspaceId: string, envId: string): Tree[] | null {
  useEffect(() => void readTrees(workspaceId, envId), [workspaceId, envId]);
  return useTrees((state) => state[treesKey(workspaceId, envId)] ?? null);
}

/** A worktree as it was last read. */
export const treeNow = (workspaceId: string, envId: string, path: string): Tree | undefined => useTrees.getState()[treesKey(workspaceId, envId)]?.find((tree) => tree.path === path);

/** Makes a worktree on a branch, new or not, and answers its folder. */
export async function addTree(workspaceId: string, envId: string, branch: string): Promise<string> {
  const base = baseOf(workspaceId, envId);
  const { path } = await client.request<Worktree>("worktree_add", { path: base, branch, workspaceId }, envId);
  asked.delete(`${envId}\0${base}`);
  await readTrees(workspaceId, envId);
  return path;
}

/** Removes a worktree and the chats in it. `force`: also with changes that nobody committed. */
export async function removeTree(workspaceId: string, envId: string, path: string, force: boolean) {
  const base = baseOf(workspaceId, envId);
  await client.request("worktree_remove", { path, repo: base, force }, envId);
  asked.delete(`${envId}\0${base}`);
  await readTrees(workspaceId, envId);
}
