import { namedFiles } from "../lib/fileFind";
import { fileKey } from "../lib/filePlace";
import type { ProjectFile } from "../lib/protocol";
import { readNames, useNames } from "./fileFinds";
import { fileRootOf, type FileRoot } from "./fileRoots";
import { useWorkspaces } from "./workspaces";

/** The files that can be found by name: those of the folder the open workspace works in now, on its machine. */
export type Shelf = { root: FileRoot; files: readonly ProjectFile[] };

/** As they are known now; null until they were read once. */
export function shelfNow(): Shelf | null {
  const { activeId } = useWorkspaces.getState();
  const root = activeId ? fileRootOf(activeId) : null;
  if (!root?.path) return null;
  const files = useNames.getState()[fileKey(root)];
  return files ? { root, files } : null;
}

/** Reads them again, and makes the first look through them before anyone types: it folds the letters of every name. */
export async function readShelf() {
  const { activeId } = useWorkspaces.getState();
  if (!activeId) return;
  await readNames(fileRootOf(activeId));
  requestIdleCallback(() => {
    const shelf = shelfNow();
    if (shelf) namedFiles("first", shelf.files, 1);
  });
}

export const onShelf = (hear: () => void): (() => void) => useNames.subscribe(hear);
