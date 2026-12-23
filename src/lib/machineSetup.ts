// Getting a workspace ready on a machine, its folder and its repositories, as the whole window sees it: what the
// dialog that made it started is what its first screen shows, and two that ask for the same share one request.
import * as api from "./api";
import type { Workspace } from "./types";

/** `error`: why the machine could not be asked; `update`, its Crew is from before it could be. How each repository went is in the workspace. */
export type SetupState = { busy: string | null; failed: { envId: string; error: string } | null };

const IDLE: SetupState = { busy: null, failed: null };
const states = new Map<string, SetupState>();
const running = new Map<string, Promise<Workspace | null>>();
const watchers = new Set<() => void>();

function put(workspaceId: string, state: SetupState) {
  states.set(workspaceId, state);
  for (const watcher of watchers) watcher();
}

export const setupOf = (workspaceId: string): SetupState => states.get(workspaceId) ?? IDLE;

export function onSetup(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** Asked again, only what failed is tried again. The workspace as that machine has it, or null when it couldn't be asked: `setupOf` says why. */
export function setUp(workspaceId: string, envId: string): Promise<Workspace | null> {
  const key = `${workspaceId}\n${envId}`;
  const under = running.get(key);
  if (under) return under;
  put(workspaceId, { busy: envId, failed: null });
  const ended = (failed: SetupState["failed"]) => {
    running.delete(key);
    const { busy, failed: other } = setupOf(workspaceId);
    // Another machine picked meanwhile has the word.
    if (busy === envId) put(workspaceId, { busy: null, failed: failed ?? other });
  };
  const work = api.prepareWorkspace(workspaceId, envId).then(
    (workspace) => {
      ended(null);
      return workspace;
    },
    (error: unknown) => {
      const text = error instanceof Error ? error.message : String(error);
      ended({ envId, error: text.includes("Unknown method") ? "update" : text });
      return null;
    },
  );
  running.set(key, work);
  return work;
}
