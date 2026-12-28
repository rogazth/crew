import type { KeyboardEvent } from "react";
import { placeOfLibrary } from "../../state/libraryFiling";
import { undoLast } from "../../state/undo";
import { partsOf, useWorkspaceLibrary, type Scope } from "../../state/workspaceLibrary";
import { canCarry, filesWith } from "./choosing";
import { askToDelete } from "./deleting";
import { nameHere } from "./naming";

/** What the keys do on a page of the Library, but in a field: ⌘Z undoes what was done last, Delete asks to delete the file they are on with all
 *  that are chosen, and F2 renames a folder. */
export function pressInLibrary(event: KeyboardEvent<HTMLElement>, scope: Scope) {
  const at = event.target as HTMLElement;
  if (event.defaultPrevented || !event.currentTarget.contains(at) || at.matches("input, textarea")) return;
  const mod = event.metaKey || event.ctrlKey;
  const { workspaceId } = partsOf(scope);
  if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z") {
    if (!undoLast(placeOfLibrary(workspaceId))) return;
  } else if (event.key === "Delete" || (event.metaKey && event.key === "Backspace")) {
    const key = at.closest<HTMLElement>("[data-key]")?.dataset.key;
    const takes = useWorkspaceLibrary.getState()[scope]?.takes ?? [];
    const files = key ? filesWith(scope, key).filter((file) => takes.includes(file.envId) && (canCarry(file) || file.missing)) : [];
    if (files.length === 0) return;
    askToDelete({ workspaceId, files });
  } else if (event.key === "F2") {
    const key = at.closest<HTMLElement>("[data-own]")?.dataset.own;
    if (!key || !useWorkspaceLibrary.getState()[scope]?.takes.length) return;
    nameHere(scope, { key });
  } else return;
  event.preventDefault();
}
