import { failureText } from "../lib/failure";
import { closeToast, showToast, useToasts, type Toast } from "./toasts";

type Way = { place: string; toast: string; run: () => void };
let last: Way | null = null;

/** Says what was done, with the way back beside it. ⌘Z does the same in that `place` for as long as it is said. */
export function sayDone(place: string, toast: Omit<Toast, "id" | "action">, back: (() => Promise<unknown>) | null) {
  if (!back) return void showToast({ about: `done:${place}`, ...toast });
  const run = () => {
    last = null;
    back().catch((failure: unknown) => sayFailed("Could not undo it", failure));
  };
  last = { place, toast: showToast({ about: `done:${place}`, ...toast, action: { label: "Undo", run } }), run };
}

/** Undoes the last thing that was done in that place. Whether there was one. */
export function undoLast(place: string): boolean {
  const way = last;
  if (way?.place !== place || !useToasts.getState().list.some(({ id }) => id === way.toast)) return false;
  closeToast(way.toast);
  way.run();
  return true;
}

export const sayFailed = (title: string, failure: unknown) => showToast({ title, text: typeof failure === "string" ? failure : failureText(failure), failed: true, waits: true });
