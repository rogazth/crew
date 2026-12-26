import type { CommandEntry, ContextReading } from "./protocol";

/** The reading a new one makes. One that does not know the window keeps the last one's, and where it compacts. Whether it is stale only the new one says. */
export function mergedReading(last: ContextReading | undefined, next: ContextReading): ContextReading {
  const { window, autoCompactAt } = next.window === undefined ? (last ?? next) : next;
  return { used: next.used, ...(window !== undefined && { window }), ...(autoCompactAt !== undefined && { autoCompactAt }), ...(next.stale && { stale: true }) };
}

/** The reading after a change in how full a conversation is. `reset`: another model, or a conversation that starts anew, of which the last one says nothing. */
export function nextReading(last: ContextReading | undefined, { reset, ...next }: ContextReading & { reset?: boolean }): ContextReading | undefined {
  if (!reset) return mergedReading(last, next);
  return next.used === 0 && next.window === undefined ? undefined : mergedReading(undefined, next);
}

/** How much of the window is used, from 0 to 1; null while its size is not known. */
export const usedShare = ({ used, window }: ContextReading): number | null => (window ? Math.min(1, used / window) : null);

/** `950`, `88k`, `1.3M`. */
export function tokenCount(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  const thousands = Math.round(tokens / 1000);
  return thousands < 1000 ? `${thousands}k` : `${Number((tokens / 1_000_000).toFixed(1))}M`;
}

/** A reading in a line. */
export function readingSaid(reading: ContextReading): string {
  const { used, window = 0 } = reading;
  return `Context: ${tokenCount(used)} of ${tokenCount(window)} tokens, ${Math.round((usedShare(reading) ?? 0) * 100)}% used`;
}

/** The setting for the most a bot's conversation holds, and what crewd takes it for (crew-core/src/bot_episode.rs). */
export const CAP_KEY = "bots:context-cap";
export function capOf(raw: string | null): number {
  const said = raw?.trim() ?? "";
  return /^\d+$/.test(said) ? Math.min(1_000_000, Math.max(100_000, Number(said))) : 200_000;
}

/** Where a bot's conversation starts anew: at the setting, or before if the model holds less, so that its provider never compacts it. */
export const newStartAt = (cap: number, { window, autoCompactAt }: ContextReading): number =>
  Math.min(cap, ...[window, autoCompactAt].flatMap((limit) => (limit ? Math.floor(limit * 0.9) : [])));

export const COMPACT = "/compact";
export const isCompact = (text: string): boolean => /^\/compact(?=\s|$)/.test(text.trim());
/** Whether a chat's provider can compact when it is asked. A bot's list never has it. */
export const canCompact = (commands: readonly CommandEntry[] | undefined): boolean => commands?.some(({ kind, name }) => kind === "command" && name === "compact") ?? false;
