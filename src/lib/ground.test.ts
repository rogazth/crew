import { expect, it } from "vitest";
import { groundOfLogo } from "./ground";

/** A square of 10 by 10, with so many points of each ink and the rest clear. */
const drawn = (...inks: [count: number, r: number, g: number, b: number][]) => {
  const pixels = inks.flatMap(([count, ...rgb]) => Array.from({ length: count }, () => [...rgb, 255]).flat());
  return new Uint8ClampedArray([...pixels, ...new Array<number>(400 - pixels.length).fill(0)]);
};

it("puts something under a logo that would not be seen, and leaves the rest", () => {
  expect(groundOfLogo(drawn([50, 36, 41, 47]))).toBe("light");
  // A black tile is as lost in the dark as black ink, but for what is drawn on it.
  expect(groundOfLogo(drawn([90, 0, 0, 0], [10, 255, 255, 255]))).toBe("light");
  expect(groundOfLogo(drawn([40, 255, 255, 255]))).toBe("dark");
  expect(groundOfLogo(drawn([40, 94, 106, 210]))).toBeNull();
  expect(groundOfLogo(drawn([20, 0, 0, 0], [20, 242, 78, 30]))).toBeNull();
  expect(groundOfLogo(drawn([30, 0, 0, 0], [70, 255, 255, 255]))).toBeNull();
});
