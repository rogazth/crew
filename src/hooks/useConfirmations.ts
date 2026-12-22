import { useCallback, useState } from "react";
import type { Confirm } from "../chrome/ConfirmDialog";
import { LOCAL, centralOf, envOf, workspaceOn } from "../lib/client/registry";
import { closePrompt, unsavedCost, workspaceCost } from "../lib/confirm";
import { isOff } from "../lib/envText";
import type { Session, Workspace, Worktree } from "../lib/types";
import { commandsCost, isDirtyRefusal, removalCost, worktreeLabel } from "../lib/worktrees";
import { placesOf } from "./useEnvLinks";

type Deps = {
  /** A deleted session loses its tabs, once crewd has deleted it. */
  closeTabsFor: (sessionId: string) => void;
  removeSession: (id: string) => Promise<void>;
  removeWorkspace: (id: string) => void | Promise<void>;
  removeWorktree: (tree: Worktree, force: boolean) => Promise<void>;
  /** Git's list now, when a removal meets work the last listing did not count. */
  rereadWorktrees: () => Promise<Worktree[]>;
};

/** What removing it says, from every machine with a folder for it. */
function costOf(workspace: Workspace): string {
  const places = placesOf(workspace.id);
  // Only one of the shared list goes from a machine that is off; any other is refused.
  const shared = centralOf(LOCAL) !== null && workspaceOn(workspace.id, LOCAL) !== null;
  return workspaceCost(places.length, shared ? places.flatMap(({ name, link }) => (link && isOff(link) ? [name] : [])) : []);
}

/** Every destructive prompt of the shell, behind one dialog. */
export function useConfirmations({ closeTabsFor, removeSession, removeWorkspace, removeWorktree, rereadWorktrees }: Deps) {
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const askSession = useCallback(
    (session: Session) =>
      setConfirm({
        title: `Delete ${session.kind === "bot" ? "bot" : "session"} "${session.name}"?`,
        description: "Removes its history from this workspace. Can’t be undone.",
        action: "Delete",
        onConfirm: async () => {
          await removeSession(session.id);
          closeTabsFor(session.id);
        },
      }),
    [closeTabsFor, removeSession],
  );

  const askSessions = useCallback(
    (list: Session[]) => {
      const [only] = list;
      if (list.length === 1 && only) return askSession(only);
      // Confirmed again after a failure, only what is still there is asked for.
      let left = list;
      setConfirm({
        title: `Delete ${list.length} items?`,
        description: "Removes their history from this workspace. Can’t be undone.",
        action: "Delete",
        onConfirm: async () => {
          const results = await Promise.allSettled(left.map((session) => removeSession(session.id)));
          left.forEach((session, at) => results[at]?.status === "fulfilled" && closeTabsFor(session.id));
          left = left.filter((_, at) => results[at]?.status === "rejected");
          const failed = results.find((result) => result.status === "rejected");
          if (failed) throw failed.reason;
        },
      });
    },
    [askSession, closeTabsFor, removeSession],
  );

  /** `unsaved` names the files of its tabs whose edits go with them. */
  const askWorkspace = useCallback(
    (workspace: Workspace, unsaved: string[]) => {
      const folder = workspace.root || workspace.path;
      setConfirm({
        title: `Remove workspace "${workspace.name}"?`,
        description: [costOf(workspace), unsavedCost(unsaved)]
          .filter(Boolean)
          .join(" "),
        action: "Remove",
        ...(folder ? { folder: { path: folder, show: envOf(workspace.id) === LOCAL } } : {}),
        onConfirm: () => removeWorkspace(workspace.id),
      });
    },
    [removeWorkspace],
  );

  /**
   * Git keeps the branch; what goes is the folder, what nobody committed in it,
   * and its sessions. Nothing closes until crewd has removed it. The count comes
   * from the last listing, so git may know of work the prompt did not: crewd
   * refuses, and the prompt asks again with git's count, forced this time.
   * `unsaved` names the files of its tabs whose edits go with them.
   */
  const askWorktree = useCallback(
    (tree: Worktree, sessions: Session[], unsaved: string[], commands: string[] = []) => {
      const prompt = (listed: Worktree, force: boolean): Confirm => ({
        title: `Remove worktree "${worktreeLabel(listed)}"?`,
        description: [removalCost(listed.dirty, sessions.length, listed.locked), commandsCost(commands), unsavedCost(unsaved)]
          .filter(Boolean)
          .join(" "),
        action: "Remove",
        onConfirm: async () => {
          try {
            await removeWorktree(listed, force);
          } catch (error) {
            if (force || !isDirtyRefusal(error)) throw error;
            const fresh = (await rereadWorktrees()).find((entry) => entry.path === listed.path) ?? listed;
            return prompt(fresh, true);
          }
          for (const session of sessions) closeTabsFor(session.id);
        },
      });
      setConfirm(prompt(tree, tree.dirty > 0 || tree.locked !== null));
    },
    [closeTabsFor, removeWorktree, rereadWorktrees],
  );

  /**
   * A session's tab closes without a word, whatever runs in it: a bot's
   * turn belongs to the daemon. `unsaved` names the files whose edits the close
   * loses; confirming is what discards them.
   */
  const askCloseTabs = useCallback((unsaved: string[], count: number, onConfirm: () => void) => {
    const prompt = closePrompt(count, unsaved);
    if (prompt) setConfirm({ ...prompt, onConfirm });
    else onConfirm();
  }, []);

  const close = useCallback(() => setConfirm(null), []);

  return {
    confirm,
    ask: setConfirm,
    askCloseTabs,
    askSession,
    askSessions,
    askWorkspace,
    askWorktree,
    close,
  };
}
