import { expect, test } from "vitest";
import type { UsageTokens } from "./protocol";
import { dayTotal, tokenDays, tokensSaid } from "./tokens";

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
  expect(read.top).toBe(150);
});

test("one that spent nothing is not there, and the axis is round over the most of a day", () => {
  const nothing = { provider: "grok", day: "2026-12-28", model: "m", input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  expect(tokenDays([nothing], NOW)).toMatchObject({ providers: [], top: 3 });
  expect(tokenDays([spent("claude", "2026-12-28", 13_000_000)], NOW).top).toBe(15_000_000);
  expect(tokenDays([spent("claude", "2026-12-28", 9_500_000)], NOW).top).toBe(12_000_000);
});

test("how many, in few characters", () => {
  expect([0, 850, 4_210_000, 9_960_000, 176_600_000, 999_800, 999_900_000, 1_240_000_000].map(tokensSaid)).toEqual(["0", "850", "4.2M", "10M", "177M", "1M", "1B", "1.2B"]);
});
