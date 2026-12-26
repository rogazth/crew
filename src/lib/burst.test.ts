import { expect, it } from "vitest";
import { BURST, claim, fits } from "./burst";

it("lets the same thing through once in its time, and each on its own", () => {
  const held = new Map<string, number>();
  expect([claim(held, "a", 0, 100), claim(held, "a", 99, 100), claim(held, "b", 99, 100), claim(held, "a", 100, 100)]).toEqual([true, false, true, true]);
});

it("remembers the last ones and no more", () => {
  const held = new Map<string, number>();
  for (let at = 0; at < 200; at += 1) claim(held, `k${at}`, at, 100);
  expect(held.size).toBeLessThanOrEqual(50);
  expect(held.has("k199")).toBe(true);
});

it("shows a few of those that come together", () => {
  const recent: number[] = [];
  expect([0, 1, 2, 3, 4].map((at) => fits(recent, at))).toEqual([true, true, true, false, false]);
  expect(fits(recent, BURST.ms)).toBe(true);
});
