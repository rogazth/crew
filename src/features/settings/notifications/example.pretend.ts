import type { News } from "../../../state/notices";
import { playSound } from "../../../lib/sounds";
import { useNoticeChoices } from "../../../state/noticeChoices.pretend";
import { showToast, type Toast } from "../../../state/toasts";

type Kind = News["kind"];

/** One of each, as the window says them. */
const EXAMPLES: Record<Kind, Pick<Toast, "title" | "text" | "lead">> = {
  "needs-input": { title: "Fix the date tests", text: "Asks: Which time zone should they use?", lead: { provider: "claude" } },
  approval: { title: "Clean the build folder", text: "Asks to run a command", lead: { provider: "codex" } },
  done: { title: "Update the changelog", text: "Finished", lead: { provider: "claude" } },
  error: { title: "Review the open changes", text: "The provider didn’t answer", lead: { provider: "codex" } },
  process: { title: "web", text: "Stopped with code 1", lead: "service" },
};

let last: Kind | null = null;

/** Those that are on: with none there is no example. */
export const canShow = (kinds: Record<Kind, { enabled: boolean }>) => (Object.keys(EXAMPLES) as Kind[]).filter((kind) => kinds[kind].enabled);

/** Says one as it would be said now, and the next time the one after it. */
export function showExample() {
  const { kinds, toasts, volume } = useNoticeChoices.getState();
  const on = canShow(kinds);
  const kind = on[(last === null ? 0 : on.indexOf(last) + 1) % on.length];
  if (!kind) return;
  last = kind;
  // As one that waits, whatever it is: under those that really do it would not be seen.
  if (toasts) showToast({ ...EXAMPLES[kind], about: "example", failed: kind === "error" || kind === "process", waits: true });
  playSound(kinds[kind].sound, volume, kind);
}
