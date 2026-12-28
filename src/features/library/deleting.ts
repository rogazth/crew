import { create } from "zustand";
import { deleteFiles } from "../../state/libraryFiling";
import type { Entry } from "../../state/workspaceLibrary";

/** The files that are asked about before they are deleted (DeleteFiles.tsx). `onDeleted`: for a page of the file itself, which leaves it. */
export type Deleting = { workspaceId: string; files: readonly Entry[]; onDeleted?: (() => void) | undefined };
export const useDeleting = create<{ now: Deleting | null }>()(() => ({ now: null }));

/** Of the person's own files the Library has only where they are: nothing is lost with that, so it is not asked. */
export function askToDelete(ask: Deleting) {
  if (ask.files.every(({ original }) => original)) deleteAsked(ask);
  else useDeleting.setState({ now: ask });
}

export function deleteAsked({ workspaceId, files, onDeleted }: Deleting) {
  useDeleting.setState({ now: null });
  void deleteFiles(workspaceId, files);
  onDeleted?.();
}
