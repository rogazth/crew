import type { RuleOrigin, SessionUpdated } from "./protocol";

/** The learned entries hold this many, or this many characters (`crew_core::rules`). The user's have no cap. */
export const LEARNED_MAX_ENTRIES = 200;
export const LEARNED_MAX_CHARS = 8_000;

/** The counter appears from here, so it does not nag a memory that is nowhere near full. */
const SHOW_FROM = 0.8;

/** What an entry says of who wrote it and when, as a stored rule or a row being edited has it. */
type Written = { origin?: RuleOrigin | undefined; createdAt?: number | undefined };

const learnedOf = (rules: (Written & { body: string })[]) => rules.filter((rule) => rule.origin === "learned" || rule.origin === "dreaming");

/**
 * What a card says of who wrote an entry: "From you", or "Learned" with the day it was
 * made, and "overnight" when the tidy-up wrote it.
 */
export function entryBadge(rule: Written, locale?: string): { label: string; learned: boolean } {
  if (rule.origin === "learned" || rule.origin === "dreaming") {
    const day = rule.createdAt ? new Date(rule.createdAt).toLocaleDateString(locale, { day: "numeric", month: "short" }) : "";
    const parts = ["Learned", ...(day ? [day] : []), ...(rule.origin === "dreaming" ? ["overnight"] : [])];
    return { label: parts.join(" · "), learned: true };
  }
  return { label: "From you", learned: false };
}

/**
 * "Learned 160 of 200" (or of 8,000 characters, whichever is nearer its cap) once the learned
 * entries pass 80% of it; null before, and when there are none.
 */
export function capNote(rules: (Written & { body: string })[]): string | null {
  const learned = learnedOf(rules);
  const chars = learned.reduce((sum, rule) => sum + [...rule.body].length, 0);
  const byEntries = learned.length / LEARNED_MAX_ENTRIES;
  const byChars = chars / LEARNED_MAX_CHARS;
  if (Math.max(byEntries, byChars) < SHOW_FROM) return null;
  return byEntries >= byChars
    ? `Learned ${learned.length} of ${LEARNED_MAX_ENTRIES}`
    : `Learned ${chars.toLocaleString("en-US")} of ${LEARNED_MAX_CHARS.toLocaleString("en-US")} characters`;
}

/** What the card offers on an entry: every one can be edited and removed; only a learned one can be kept as the user's. */
export function entryActions(rule: Written): { edit: true; remove: true; keepAsMine: boolean } {
  return { edit: true, remove: true, keepAsMine: rule.origin === "learned" || rule.origin === "dreaming" };
}

/** Whether a `session-updated` event is about this bot: what makes its open dialog read its memory again. */
export function changesMemoryOf(botId: string, payload: unknown): boolean {
  return (payload as SessionUpdated | undefined)?.session?.id === botId;
}
