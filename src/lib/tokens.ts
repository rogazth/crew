import { PROVIDERS } from "./models";
import type { UsageTokens } from "./protocol";

/** How far back crewd keeps them, today included. */
const DAYS = 30;

/** What a provider's models went through, by day from the first. */
export type TokensOf = { provider: string; total: number; byDay: number[] };
export type TokenDays = {
  /** The start of each, by this clock. */
  days: number[];
  /** Those with any, in the order providers always have. */
  providers: TokensOf[];
  /** What the axis goes up to: a round number, at the most of a day or over it. */
  top: number;
};

const two = (value: number) => String(value).padStart(2, "0");
const keyOf = (day: Date) => `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
const wholeOf = ({ input, output, cacheWrite, cacheRead }: UsageTokens) => input + output + cacheWrite + cacheRead;

/** The last days of what every machine counted. Whose account it was nobody knows: crewd counts by model. */
export function tokenDays(tokens: readonly UsageTokens[], now: number): TokenDays {
  const today = new Date(now);
  // By the calendar: a day can have 23 or 25 hours.
  const days = Array.from({ length: DAYS }, (_, at) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DAYS - 1 - at)));
  const place = new Map(days.map((day, at) => [keyOf(day), at]));
  const found = new Map<string, number[]>();
  for (const one of tokens) {
    const at = place.get(one.day);
    if (at === undefined) continue;
    const byDay = found.get(one.provider) ?? Array<number>(DAYS).fill(0);
    byDay[at]! += wholeOf(one);
    found.set(one.provider, byDay);
  }
  const providers = PROVIDERS.flatMap(({ id }): TokensOf[] => {
    const byDay = found.get(id);
    const total = byDay?.reduce((sum, some) => sum + some, 0) ?? 0;
    return byDay && total > 0 ? [{ provider: id, total, byDay }] : [];
  });
  return { days: days.map((day) => day.getTime()), providers, top: roundOver(Math.max(0, ...days.map((_, at) => dayTotal(providers, at)))) };
}

export const dayTotal = (providers: readonly TokensOf[], at: number): number => providers.reduce((sum, { byDay }) => sum + byDay[at]!, 0);

/** Parts of an axis in three steps that read round. */
const ROUND = [1.5, 3, 4.5, 6, 7.5, 9, 12, 15];
function roundOver(most: number): number {
  if (most <= 0) return 3;
  const size = 10 ** Math.floor(Math.log10(most));
  return Math.max(3, ROUND.find((step) => step * size >= most)! * size);
}

const SIZES = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
] as const;

/** "177M", "4.2M", "850": one decimal only under ten. */
export function tokensSaid(count: number): string {
  // What would be rounded to a thousand of a size is one of the next.
  const [size, letter] = SIZES.find(([size]) => count >= size * 0.9995) ?? [1, ""];
  const many = count / size;
  return `${letter && many < 9.95 ? Number(many.toFixed(1)) : Math.round(many)}${letter}`;
}
