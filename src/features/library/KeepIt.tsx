import { keepFiles } from "../../state/libraryFiling";
import type { Entry } from "../../state/workspaceLibrary";

/** Beside when a file goes, what keeps it. It is over its card, which is a button by itself, in the room that is left for it (FileTile.tsx). */
export function KeepIt({ workspaceId, file, list }: { workspaceId: string; file: Entry; list: boolean }) {
  return (
    <button
      type="button"
      aria-label={`Keep ${file.name} forever`}
      className={`no-drag absolute grid place-items-center rounded-r1 bg-on px-2 text-small font-medium text-t1 transition-colors duration-120 hover:bg-lit ${list ? "top-1/2 right-36 h-6 -translate-y-1/2" : "right-1 bottom-1 h-[18px]"}`}
      onClick={(event) => {
        event.stopPropagation();
        // It goes, and the keys stay with its file.
        event.currentTarget.closest("[data-key]")?.querySelector<HTMLElement>("[data-cover]")?.focus({ preventScroll: true });
        void keepFiles(workspaceId, [file], true);
      }}
    >
      Keep
    </button>
  );
}
