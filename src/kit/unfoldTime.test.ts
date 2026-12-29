import { expect, it } from "vitest";
import { waitsFor } from "./unfoldTime";

it("waits a little longer than it takes to go, so that a transition that never ends does not leave it drawn", () => {
  expect(waitsFor(false)).toBeGreaterThan(180);
  expect(waitsFor(false)).toBeLessThan(400);
});

it("does not wait at all with the motion turned down", () => {
  expect(waitsFor(true)).toBe(0);
});
