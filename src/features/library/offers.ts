import { kindOf } from "../../lib/library";
import { isComingTo, useComing } from "../../state/libraryUploads";
import type { useSessions } from "../../state/sessions";
import { partsOf, useWorkspaceLibrary, type Entry, type Scope } from "../../state/workspaceLibrary";

/** Whether some machine of the workspace takes files into the library, and folders. */
export const useTakes = (scope: Scope): boolean => useWorkspaceLibrary((state) => (state[scope]?.takes.length ?? 0) > 0);

/** Whether none of the machines that could change something of the workspace's library can be asked now. `on`: those that have it. */
export const useAllOff = (workspaceId: string, on?: readonly string[]): boolean =>
  useWorkspaceLibrary((state) => !state[workspaceId]?.takes.some((envId) => (!on || on.includes(envId)) && !state[workspaceId]!.off.includes(envId)));

/** Whether a file has a tab to be read in. */
export const opens = (file: Entry) => !file.missing && kindOf(file.name) !== "other";

/** Whether what they are can be changed: their machine knows how. */
export const changes = (scope: string, files: readonly Entry[]) => files.every(({ envId }) => useWorkspaceLibrary.getState()[scope]?.takes.includes(envId));
/** Whether they can be kept past their days: a machine that says whether they are does that too, folders or not. */
export const keeps = (files: readonly Entry[]) => files.every(({ kept }) => kept !== undefined);
/** Whether something can be done to what is shown, one file at a time: from its corner, or from the menu. */
export const useDots = (scope: Scope): boolean =>
  useWorkspaceLibrary((state) => {
    const held = state[scope];
    return held !== undefined && (held.takes.length > 0 || held.keys.some((key) => held.entries[key]!.kept !== undefined));
  });
/** With the path alone to offer there is no menu: one choice is none. */
export const hasMenu = (scope: string, files: readonly Entry[]): boolean => changes(scope, files) || keeps(files) || (files.length === 1 && (files[0]!.sessionId !== null || opens(files[0]!)));

/** A folder that fills itself has a menu while there is more to it than opening it: the person's takes files, and a chat's or a bot's leads to it while it is here. */
export const hasSourceMenu = (id: string, rows: ReturnType<typeof useSessions.getState>["rows"]): boolean => id === "you" || rows[id] !== undefined;

/** The files on their way into what is shown, by id: each gives way to its file once that is listed. */
export function useUploads(scope: Scope): string[] {
  const { workspaceId, folder, own } = partsOf(scope);
  const entries = useWorkspaceLibrary((state) => state[scope]?.entries);
  const ids = useComing(({ list }) =>
    list
      .filter((one) => (folder === null || own !== null) && isComingTo(one, workspaceId, own ?? "") && !(one.key && entries?.[one.key]))
      .map(({ id }) => id)
      .join(),
  );
  return ids ? ids.split(",") : [];
}

