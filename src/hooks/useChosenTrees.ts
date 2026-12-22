// The sidebar's worktree sections are those of the machine chosen for the
// workspace, not of the session on screen: they hold still while one of another
// machine is looked at.
import { useSyncExternalStore } from "react";
import { startOf, subscribeLinks, workspaceOn } from "../lib/client/registry";
import { LOCAL } from "../lib/client/route";
import type { Workspace } from "../lib/types";
import { useWorktrees, type Worktrees } from "./useWorktrees";

export function useChosenTrees(workspace: Workspace | null, shownEnv: string, shown: Worktrees) {
  const id = workspace?.id ?? null;
  const env = useSyncExternalStore(subscribeLinks, () => (id ? startOf(id).env : LOCAL));
  const elsewhere = workspace !== null && env !== shownEnv;
  // Not set up there, it has no folder and so no worktrees.
  const row = elsewhere ? (workspaceOn(workspace.id, env) ?? { ...workspace, path: "" }) : workspace;
  const other = useWorktrees(elsewhere ? row : null, env);
  return { env, workspace: row, trees: elsewhere ? other : shown, elsewhere };
}
