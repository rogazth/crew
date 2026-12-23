import { useCallback, useEffect, useMemo, useState } from "react";
import * as api from "../lib/api";
import { client } from "../lib/client";
import { fileKey } from "../lib/fileKey";
import { publishWorktrees } from "../lib/placeStore";
import type { WorktreesChanged } from "../lib/protocol";
import type { Workspace, Worktree } from "../lib/types";
import { asListed, branchBase } from "../lib/worktrees";
import { useEnvOf } from "./useEnvLinks";

/** Until git answers, the workspace folder stands in as its only worktree. */
const standIn = (path: string): Worktree => ({ path, branch: null, main: true, add: 0, del: 0, dirty: 0, locked: null });

/**
 * The workspace's worktrees as git lists them, from the repository its
 * branches come from (`branchBase`): the workspace's folder when it was opened
 * on one, its one repository when it has a folder of its own. The main
 * checkout still answers to the workspace's path, where its sessions start. Read on every workspace switch,
 * whenever the window comes back, and as soon as the daemon sees them change
 * on disk, since worktrees are made and removed outside crew too. Each workspace's last answer is kept, so switching back
 * shows it while git is asked again, which on a remote machine takes a moment.
 */
/** `on` asks a machine other than the one the workspace is worked on now. */
export function useWorktrees(workspace: Workspace | null, on?: string) {
  const path = workspace?.path ?? "";
  const name = workspace?.name ?? "";
  const base = branchBase(workspace);
  /** Where git is asked: the base repository, else the workspace's folder, which stands in alone. */
  const from = base.path ?? path;
  const worked = useEnvOf(workspace?.id ?? null);
  const envId = on ?? worked;
  // Two machines can have the same path: what is kept is the machine's and the path's.
  const key = fileKey(envId, from);
  // A few rows per workspace shown, so keeping them all costs next to nothing.
  const [listed, setListed] = useState<Record<string, Worktree[]>>({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!from) return;
    let cancelled = false;
    const read = () =>
      void api
        .listWorktrees(from, envId)
        .then((list) => !cancelled && setListed((prev) => ({ ...prev, [key]: list })))
        .catch(() => {});
    read();
    window.addEventListener("focus", read);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", read);
    };
  }, [from, envId, key, tick]);

  const answer = listed[key];
  // The chat's context row reads the same answer.
  useEffect(() => {
    if (from && answer) publishWorktrees(from, answer, envId);
  }, [from, envId, answer]);
  const known = !!answer && answer.length > 0;
  const list = useMemo(
    () => asListed(answer && answer.length > 0 ? answer : path ? [standIn(path)] : [], { path, name }),
    [answer, path, name],
  );
  const main = list.find((tree) => tree.main) ?? list[0] ?? null;

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // The daemon watches the repo from its first listing on.
  useEffect(() => {
    if (!from) return;
    const unsubscribe = client.on("worktrees-changed", (payload, env) => {
      if (env === envId && (payload as WorktreesChanged).path === from) refresh();
    });
    return () => unsubscribe();
  }, [from, envId, refresh]);

  const blocked = base.blocked;
  const id = workspace?.id;
  const create = useCallback(
    async (branch: string) => {
      if (blocked) throw new Error(blocked);
      const tree = await api.addWorktree(from, branch, id, envId);
      // Git may have made it on a try that failed later: then it is in the list already.
      setListed((prev) =>
        prev[key] ? { ...prev, [key]: [...prev[key].filter((entry) => entry.path !== tree.path), tree] } : prev,
      );
      refresh();
      return tree;
    },
    [from, envId, id, key, blocked, refresh],
  );

  /** Git's answer now, for a caller that cannot wait for the next focus. */
  const reread = useCallback(async () => {
    // Not on this machine yet: it has no folder for git to read.
    if (!from) return [];
    const fresh = await api.listWorktrees(from, envId);
    setListed((prev) => ({ ...prev, [key]: fresh }));
    return asListed(fresh, { path, name });
  }, [from, envId, key, path, name]);

  const remove = useCallback(
    async (tree: Worktree, force: boolean) => {
      await api.removeWorktree(from, tree.path, force, envId);
      setListed((prev) =>
        prev[key] ? { ...prev, [key]: prev[key].filter((entry) => entry.path !== tree.path) } : prev,
      );
      refresh();
    },
    [from, envId, key, refresh],
  );

  return {
    list,
    /** Whether `list` is git's answer yet, or the workspace folder standing in for it. */
    known,
    /** The main checkout: where the window works when nothing on screen names a worktree. */
    main,
    refresh,
    reread,
    create,
    remove,
    /** Why no branch can be made here, in words for the person; null when one can. */
    branching: blocked,
    /** The repository branches come from, for what names their folders. */
    base: base.path,
  };
}

export type Worktrees = ReturnType<typeof useWorktrees>;
