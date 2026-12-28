import { expect, it } from "vitest";
import { roomFor } from "./bloubLive";

it("draws as many live as fit in their part of a frame, by what one took", () => {
  // The first may take much more: it does not count.
  expect(roomFor([30, 0.2, 0.2, 0.3, 0.2, 0.2])).toBe(6);
  expect(roomFor([9, 0.9, 0.9, 0.9, 0.9, 0.9])).toBe(2);
  // As measured without a graphics card.
  expect(roomFor([1.4, 1.9, 1.6, 1.8, 1.7, 1.9])).toBe(0);
  expect(roomFor([40, 30, 25, 28, 31, 30])).toBe(0);
});
