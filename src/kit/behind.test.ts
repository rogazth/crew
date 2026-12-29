import { expect, test } from "vitest";
import { backWith } from "./behind";

const HIGH = 400;

test("with its drawer in its place, it comes as that one goes down", () => {
  const from = { down: 0, back: 1 };
  expect([0, 100, 200, 400].map((down) => backWith(down, HIGH, from))).toEqual([1, 0.75, 0.5, 0]);
});

test("taken on its way, it starts from where it was and ends with its drawer", () => {
  // The two are not at the same height of their ways, as a throw gives them its own curve.
  const from = { down: 100, back: 0.6 };
  expect(backWith(100, HIGH, from)).toBe(0.6);
  expect(backWith(400, HIGH, from)).toBe(0);
  expect(backWith(0, HIGH, from)).toBe(1);
  expect(backWith(99, HIGH, from)).toBeCloseTo(0.6, 1);
});

test("a drawer pulled over its place leaves it as it is", () => {
  expect(backWith(-20, HIGH, { down: 0, back: 1 })).toBe(1);
  expect(backWith(-20, HIGH, { down: 50, back: 0.5 })).toBe(1);
});
