import { LOCAL } from "../../../lib/client/registry";
import { machineName } from "../../../state/machines";
import { INSIDE, stepOut, useInside } from "../pages/inside";
import { showPage, useDraft } from "./draft";

const ASKS = { name: "What is this workspace for?", context: "What should agents know about?", connectors: "What can it use?" };

/** What is asked now, which is the dialog's title, and the way back from a list to add from. */
export function useQuestion(envId: string): { words: string; onBack: (() => void) | null } {
  const step = useDraft((state) => state.step);
  const page = useDraft((state) => state.page);
  const inside = useInside((state) => state.path.at(-1));
  const back = () => showPage(null);
  if (step !== "context" || !page) return { words: ASKS[step], onBack: null };
  if (page === "folders") return { words: envId === LOCAL ? "Which folder?" : `Which folder on ${machineName(envId)}?`, onBack: back };
  return inside ? { words: INSIDE[inside], onBack: () => void stepOut() } : { words: "Which repository?", onBack: back };
}
