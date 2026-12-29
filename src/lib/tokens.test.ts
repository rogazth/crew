import { expect, test } from "vitest";
import type { UsageTokens } from "./protocol";
import { dayTotal, groupsOf, shareSaid, splitOf, tokenDays, tokensSaid, totalOf } from "./tokens";

const NOW = new Date(2026, 11, 28, 15).getTime();
const spent = (provider: string, day: string, input: number, model = "m"): UsageTokens => ({ provider, day, model, input, output: 1, cacheWrite: 2, cacheRead: 3 });

test("the last thirty days, by provider, with all that was counted of each model on each machine", () => {
  const read = tokenDays([spent("codex", "2026-12-28", 94), spent("claude", "2026-12-28", 4), spent("claude", "2026-12-28", 4, "other"), spent("claude", "2026-11-29", 14), spent("claude", "2026-11-28", 1000)], NOW);
  expect(read.days).toHaveLength(30);
  expect(new Date(read.days[0]!).getDate()).toBe(29);
  expect(read.providers.map(({ provider, total }) => [provider, total])).toEqual([
    ["claude", 40],
    ["codex", 100],
  ]);
  expect(dayTotal(read.providers, 29)).toBe(120);
  expect(read.rules).toEqual([0, 50, 100, 150]);
});

test("one that spent nothing is not there, and the axis is round over the most of a day", () => {
  const nothing = { provider: "grok", day: "2026-12-28", model: "m", input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  expect(tokenDays([nothing], NOW)).toMatchObject({ providers: [], rules: [0, 1] });
  expect(tokenDays([spent("claude", "2026-12-28", 13_000_000)], NOW).rules).toEqual([0, 5_000_000, 10_000_000, 15_000_000]);
  expect(tokenDays([spent("claude", "2026-12-28", 9_500_000)], NOW).rules.at(-1)).toBe(10_000_000);
});

test("how many, in few characters", () => {
  expect([0, 850, 4_210_000, 9_960_000, 176_600_000, 999_800, 999_900_000, 1_240_000_000].map(tokensSaid)).toEqual(["0", "850", "4.2M", "10M", "177M", "1M", "1B", "1.2B"]);
});

test("by model, the most first, over as many days as are asked for and without the providers that are off", () => {
  const all = [spent("claude", "2026-12-28", 4, "small"), spent("claude", "2026-12-27", 94, "big"), spent("claude", "2026-12-22", 14, "big"), spent("claude", "2026-12-21", 1000, "old"), spent("codex", "2026-12-28", 4)];
  const week = tokenDays(all, NOW, 7);
  expect(week.days).toHaveLength(7);
  expect(week.providers[0]!.models.map(({ model, total, byDay }) => [model, total, byDay])).toEqual([
    ["big", 120, [20, 0, 0, 0, 0, 100, 0]],
    ["small", 10, [0, 0, 0, 0, 0, 0, 10]],
  ]);
  expect(week.providers[0]!.models[0]!.split).toEqual({ input: 108, output: 2, cacheRead: 6, cacheWrite: 4 });
  expect(week.splits[6]).toEqual({ input: 8, output: 2, cacheRead: 6, cacheWrite: 4 });
  const [codex, ...rest] = tokenDays(all, NOW, 7, new Set(["claude"])).providers;
  expect([codex!.provider, codex!.total, rest]).toEqual(["codex", 10, []]);
});

test("a share is in whole points, and never none of what is there", () => {
  expect([shareSaid(1, 3), shareSaid(1, 1000), shareSaid(0, 5)]).toEqual(["33%", "<1%", "0%"]);
});

test("the models that are too small to be told alone are together, and one by itself is not", () => {
  const [claude, codex] = tokenDays([spent("claude", "2026-12-28", 9_994, "big"), spent("claude", "2026-12-28", 44, "some"), spent("claude", "2026-12-28", 4, "few"), spent("codex", "2026-12-28", 4, "alone")], NOW).providers;
  const groups = groupsOf(claude!, 10_070);
  expect(groups.map((models) => models.map(({ model }) => model))).toEqual([["big"], ["some", "few"]]);
  expect(totalOf(groups[1]!)).toBe(60);
  expect(splitOf(groups[1]!)).toEqual({ input: 48, output: 2, cacheRead: 6, cacheWrite: 4 });
  expect(groupsOf(codex!, 10_070).map((models) => models.length)).toEqual([1]);
});
