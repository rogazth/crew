import { expect, it } from "vitest";
import { groundOf } from "./ground";
import { svgSize } from "./smallPicture";

it("reads the size of an SVG, or the one it is drawn in", () => {
  expect(svgSize('<?xml version="1.0"?><svg width="40px" height="20" viewBox="0 0 4 2">')).toEqual({ width: 40, height: 20 });
  expect(svgSize('<svg viewBox="0 0 1200 800" width="100%">')).toEqual({ width: 1200, height: 800 });
  expect(svgSize('<svg stroke-width="3" height="100" viewBox="0,0,20,10">')).toEqual({ width: 200, height: 100 });
  expect(svgSize("<svg>")).toEqual({ width: 300, height: 150 });
});

it("puts dark lines on light, white ones on dark, and a whole picture on neither", () => {
  const of = (...pixels: number[][]) => groundOf(new Uint8ClampedArray(pixels.flat()));
  const clear = [0, 0, 0, 0];
  expect(of([0, 0, 0, 255], clear, clear)).toBe("light");
  expect(of([255, 255, 255, 255], clear, clear)).toBe("dark");
  expect(of([0, 0, 0, 255], [9, 9, 9, 255])).toBeNull();
  expect(of(clear)).toBeNull();
});
