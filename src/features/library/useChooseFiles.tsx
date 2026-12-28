import { useRef, type ReactNode } from "react";
import { addToLibrary } from "../../state/libraryUploads";
import { partsOf, type Scope } from "../../state/workspaceLibrary";

/** The system's window to choose files from this computer, into the folder that is open: what opens it, and the field it needs on the page. */
export function useChooseFiles(scope: Scope, label = "Files to add"): [() => void, ReactNode] {
  const input = useRef<HTMLInputElement>(null);
  const { workspaceId, own } = partsOf(scope);
  const field = (
    <input
      ref={input}
      type="file"
      multiple
      hidden
      aria-label={label}
      onChange={({ currentTarget }) => {
        addToLibrary(workspaceId, own ?? "", [...(currentTarget.files ?? [])]);
        currentTarget.value = "";
      }}
    />
  );
  return [() => input.current!.click(), field];
}
