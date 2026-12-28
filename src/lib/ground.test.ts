import { expect, it } from "vitest";
import { fitOf, groundOfLogo } from "./ground";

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

it("tells a picture that is a tile from one that stands on it", () => {
  const side = 24;
  const shape = (solid: (x: number, y: number) => boolean) => new Uint8ClampedArray(Array.from({ length: side * side }, (_, at) => [0, 0, 0, solid(at % side, Math.floor(at / side)) ? 255 : 0]).flat());
  const round = (radius: number) => shape((x, y) => Math.hypot(x - 11.5, y - 11.5) <= radius);
  expect(fitOf(shape(() => true), side)).toBe("whole");
  // An app's icon: a square of round corners.
  expect(fitOf(shape((x, y) => Math.hypot(Math.max(0, 5 - x, x - 18), Math.max(0, 5 - y, y - 18)) <= 5.3), side)).toBe("whole");
  expect(fitOf(round(12.2), side)).toBe("tight");
  expect(fitOf(round(8), side)).toBe("mark");
});
