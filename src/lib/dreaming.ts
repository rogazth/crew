import type { DreamChange, DreamPass, DreamUndone } from "./protocol";

/** Claude and Codex tidy their bot's memory overnight; opencode and Grok do not, so the card offers nothing for them. */
export const tidiesOvernight = (provider: string): boolean => provider === "claude" || provider === "codex";

/** "2 learned, 1 changed, 1 removed": the parts that are not zero, in the words the chat's line uses. */
export function tidySummary(changes: readonly DreamChange[]): string {
  const count = (op: string) => changes.filter((change) => change.op === op).length;
  return [
    [count("add"), "learned"],
    [count("edit"), "changed"],
    [count("remove"), "removed"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, what]) => `${n} ${what}`)
    .join(", ");
}

/** When a run was, as the card puts it: "today", "last night", else the day. */
export function tidyWhen(at: number, now: number = Date.now(), locale?: string): string {
  const day = (ms: number) => {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "last night";
  return new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** The card's line for a run: "Tidied last night: 2 learned, 1 removed", or what the undo did. */
export function tidyLine(pass: DreamPass, undone: DreamUndone | null, now?: number, locale?: string): string {
  if (pass.status === "undone") {
    const kept = undone?.kept ?? 0;
    return kept > 0 ? `Undone, except ${kept} ${kept === 1 ? "entry" : "entries"} you changed since` : "Undone";
  }
  return `Tidied ${tidyWhen(pass.at, now, locale)}: ${tidySummary(pass.changes)}`;
}

/** One change as the expanded list shows it: its words, and for an edit what they replaced (struck through above). */
export function changeLine(change: DreamChange): { verb: "Learned" | "Changed" | "Removed"; text: string; before: string | null } {
  switch (change.op) {
    case "edit":
      return { verb: "Changed", text: change.body, before: change.before ?? null };
    case "remove":
      return { verb: "Removed", text: change.body, before: null };
    default:
      return { verb: "Learned", text: change.body, before: null };
  }
}

/** What a failed "Tidy now" says: the daemon's line, or a plain one. */
export const tidyError = (failure: unknown): string => (failure instanceof Error && failure.message ? failure.message : "The tidy-up could not run.");
