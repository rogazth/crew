import { followed, holderOf, isUnder } from "../lib/libraryFolders";
import { goBack, goInside, renameInside, subviewOf, useSubviews } from "./subviews";
import { folderMoved, openWhole, partsOf, scopeOf, useWorkspaceLibrary, type Scope } from "./workspaceLibrary";

const FOLDER = "folder ";
/** How a folder is told from a file among what is open in the Library: by who its files are from, or by its path after a `/` when it is the person's. */
export const folderId = (folder: string): string => FOLDER + folder;
export const folderIn = (id: string | null): string | null => (id?.startsWith(FOLDER) ? id.slice(FOLDER.length) : null);

/** The id of what a folder is in: another of the person's, or the Library. */
const holderId = (folder: string): string | null => {
  const holder = folder.startsWith("/") ? holderOf(folder.slice(1)) : "";
  return holder ? folderId(`/${holder}`) : null;
};

export function openFolder(workspaceId: string, folder: string) {
  openWhole(scopeOf(workspaceId, folder));
  goInside(workspaceId, "library", folderId(folder), null, holderId(folder));
}

/** Opens a file in the page of the place, on its way back to the folder it is in. */
export function openHere(scope: Scope, key: string) {
  const { workspaceId, folder } = partsOf(scope);
  goInside(workspaceId, "library", key, null, folder === null ? null : folderId(folder));
}

/** Back to what the open one is in. */
export function goOut(workspaceId: string) {
  const into = folderIn(subviewOf(useSubviews.getState(), workspaceId, "library").within);
  goBack(workspaceId, "library", into === null ? null : holderId(into));
}

/** All of it, whatever was open. */
export const openAll = (workspaceId: string) => renameInside(workspaceId, "library", () => ({ id: null, within: null }));

/** A folder has another path, or is no more: its page follows it, or gives way to what it was in. */
export function folderGone(workspaceId: string, from: string, to: string | null) {
  if (to !== null) folderMoved(workspaceId, from, to);
  const now = (id: string | null) => {
    const folder = folderIn(id);
    if (!folder?.startsWith("/") || !isUnder(folder.slice(1), from)) return id;
    return to === null ? holderId(`/${from}`) : folderId(`/${followed(folder.slice(1), from, to)}`);
  };
  renameInside(workspaceId, "library", ({ id, within }) => {
    const [next, into] = [now(id), folderIn(now(id))];
    return { id: next, within: next === null ? null : into === null ? now(within) : holderId(into) };
  });
}

/** What was open the last time something was: the keys go back to it. */
export const useCameFrom = (workspaceId: string, id: string): boolean => useSubviews((state) => subviewOf(state, workspaceId, "library").from === id);

/** One it has files from. All of them are said with the files of any. */
export const useSource = (workspaceId: string, id: string) =>
  useWorkspaceLibrary((state) => (state[scopeOf(workspaceId, id)]?.sources.length ? state[scopeOf(workspaceId, id)] : state[workspaceId])?.sources.find((source) => source.id === id));
