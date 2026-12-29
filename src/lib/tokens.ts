import { PROVIDERS } from "./models";
import type { UsageTokens } from "./protocol";

/** How far back crewd keeps them, today included. */
export const KEPT_DAYS = 30;

/** What went in, what came out, and what was read from and written to the cache. */
export type Split = Pick<UsageTokens, "input" | "output" | "cacheRead" | "cacheWrite">;
/** What a model went through, by day from the first. */
export type ModelUse = { model: string; total: number; byDay: number[]; split: Split };
/** The same of a provider, its models from the most to the least. */
export type TokensOf = { provider: string; total: number; byDay: number[]; models: ModelUse[] };
export type TokenDays = {
  /** The start of each, by this clock. */
  days: number[];
  /** Those with any, in the order providers always have. */
  providers: TokensOf[];
  total: number;
  /** Of each day. */
  splits: Split[];
  /** Where the axis has a rule, from 0 up: round numbers, the last at the most of a day or over it. */
  rules: number[];
};

const two = (value: number) => String(value).padStart(2, "0");
const keyOf = (day: Date) => `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
const wholeOf = ({ input, output, cacheWrite, cacheRead }: Split) => input + output + cacheWrite + cacheRead;
const sumOf = (some: readonly number[]) => some.reduce((sum, one) => sum + one, 0);

const none = (): Split => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
function add(to: Split, one: Split) {
  to.input += one.input;
  to.output += one.output;
  to.cacheRead += one.cacheRead;
  to.cacheWrite += one.cacheWrite;
}

/** The last days of what every machine counted, today included, but for the providers that are `off`. Whose account it was nobody knows: crewd counts by model. */
export function tokenDays(tokens: readonly UsageTokens[], now: number, count = KEPT_DAYS, off: ReadonlySet<string> = new Set()): TokenDays {
  const today = new Date(now);
  // By the calendar: a day can have 23 or 25 hours.
  const days = Array.from({ length: count }, (_, at) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - at)));
  const place = new Map(days.map((day, at) => [keyOf(day), at]));
  const splits = days.map(none);
  const found = new Map<string, Map<string, ModelUse>>();
  for (const one of tokens) {
    const at = place.get(one.day);
    const whole = wholeOf(one);
    if (at === undefined || whole === 0 || off.has(one.provider)) continue;
    const models = found.get(one.provider) ?? new Map<string, ModelUse>();
    const use = models.get(one.model) ?? { model: one.model, total: 0, byDay: Array<number>(count).fill(0), split: none() };
    use.total += whole;
    use.byDay[at]! += whole;
    add(use.split, one);
    add(splits[at]!, one);
    models.set(one.model, use);
    found.set(one.provider, models);
  }
  const providers = PROVIDERS.flatMap(({ id }): TokensOf[] => {
    const models = [...(found.get(id)?.values() ?? [])].sort((a, b) => b.total - a.total || a.model.localeCompare(b.model));
    return models.length === 0 ? [] : [{ provider: id, total: sumOf(models.map(({ total }) => total)), byDay: days.map((_, at) => sumOf(models.map(({ byDay }) => byDay[at]!))), models }];
  });
  return { days: days.map((day) => day.getTime()), providers, total: sumOf(providers.map(({ total }) => total)), splits, rules: rulesOver(Math.max(0, ...days.map((_, at) => dayTotal(providers, at)))) };
}

export const dayTotal = (providers: readonly TokensOf[], at: number): number => sumOf(providers.map(({ byDay }) => byDay[at]!));

/** Under this part of the whole a model is not told alone. */
const SMALL = 0.01;
/** The models of a provider as a map has them: each alone, and at the end those that are too small for it, together. */
export function groupsOf({ models }: TokensOf, whole: number): ModelUse[][] {
  const small = models.filter(({ total }) => total < whole * SMALL);
  if (small.length < 2) return models.map((one) => [one]);
  return [...models.slice(0, -small.length).map((one) => [one]), small];
}

/** What some models went through between them. */
export function splitOf(models: readonly ModelUse[]): Split {
  const all = none();
  for (const { split } of models) add(all, split);
  return all;
}

export const totalOf = (some: readonly { total: number }[]): number => sumOf(some.map(({ total }) => total));

/** "38%", and "<1%" of what is there but rounds to none. */
export const shareSaid = (part: number, whole: number): string => {
  const points = Math.round((part / whole) * 100);
  return points < 1 && part > 0 ? "<1%" : `${points}%`;
};

/** What reads round from one rule to the next. */
const ROUND = [1, 2, 2.5, 5, 10];
/** Four steps at most. */
const STEPS = 4;
function rulesOver(most: number): number[] {
  const size = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, most / STEPS))));
  const step = ROUND.find((one) => one * size * STEPS >= most)! * size;
  return Array.from({ length: Math.max(1, Math.ceil(most / step)) + 1 }, (_, at) => at * step);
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
