import type { Option } from "../chrome/kit";
import { defineSetting } from "./settingsEngine/define";

/** The daemon reads this key: a number of tokens in range. */
export const CONTEXT_CAP_KEY = "bots:context-cap";

export const CONTEXT_DEFAULT = 200_000;
export const CONTEXT_MIN = 100_000;
export const CONTEXT_MAX = 1_000_000;

const PRESETS = [100_000, 150_000, 200_000, 300_000, 400_000, 600_000, 800_000, 1_000_000];

/** `150k`, `1M`. */
export function tokensLabel(tokens: number): string {
  return tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${Math.round(tokens / 1000)}k`;
}

/** A whole number of tokens brought into range; the default for anything else. */
function parseTokens(raw: string | null): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return CONTEXT_DEFAULT;
  return Math.min(CONTEXT_MAX, Math.max(CONTEXT_MIN, Number(value)));
}

/** The most a bot's conversation holds before it starts a new one, in tokens. */
export const contextCap = defineSetting<`${number}`>({
  key: CONTEXT_CAP_KEY,
  scope: "global",
  fallback: String(CONTEXT_DEFAULT) as `${number}`,
  parse: (raw) => String(parseTokens(raw)) as `${number}`,
  format: (value) => (value === String(CONTEXT_DEFAULT) ? null : value),
});

/** The presets, and the value in use when it is none of them (set elsewhere). */
export function contextChoices<T extends string>(current: T): Option<T>[] {
  const tokens = [Number(current)].filter((n) => !PRESETS.includes(n));
  const numbers = [...PRESETS, ...tokens].sort((a, b) => a - b);
  return numbers.map((n) => ({ value: String(n) as T, label: `${tokensLabel(n)} tokens` }));
}
