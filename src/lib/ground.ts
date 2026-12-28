export type Ground = "light" | "dark" | null;

/** One that is mostly clear is drawn on something: on light if what it has is dark, as a chart's words, and on dark if it is white. */
export function groundOf(pixels: Uint8ClampedArray): Ground {
  let seen = 0;
  let light = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = pixels[at + 3]! / 255;
    seen += alpha;
    light += (alpha * (0.2126 * pixels[at]! + 0.7152 * pixels[at + 1]! + 0.0722 * pixels[at + 2]!)) / 255;
  }
  if (seen === 0 || seen / (pixels.length / 4) > 0.8) return null;
  return light / seen > 0.7 ? "dark" : "light";
}

/** What a logo is drawn on, on each of the two sheets, when it would not read there: one of dark ink in the dark, and one of white ink in the light.
 *  One with colour, or with a ground of its own, reads on both. */
export function groundOfLogo(pixels: Uint8ClampedArray): Ground {
  let seen = 0;
  let dark = 0;
  let light = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = pixels[at + 3]! / 255;
    const bright = (0.2126 * pixels[at]! + 0.7152 * pixels[at + 1]! + 0.0722 * pixels[at + 2]!) / 255;
    seen += alpha;
    if (bright < 0.3) dark += alpha;
    if (bright > 0.93) light += alpha;
  }
  if (dark > seen * 0.8) return "light";
  return light > seen * 0.8 ? "dark" : null;
}

/** How a picture goes on a tile. `whole`: it is a tile already, and covers it. `mark`: it stands on it, with air of its own. `tight`: a mark that
 *  reaches its edges, as a round one: it needs air. */
export type Fit = "whole" | "mark" | "tight";

/** From the points of a picture drawn on a square of `side`. The corners looked at are a little inside, so one with round corners is still whole. */
export function fitOf(pixels: Uint8ClampedArray, side: number): Fit {
  const solid = (x: number, y: number) => pixels[(y * side + x) * 4 + 3]! > 127;
  const near = Math.floor(side / 12);
  const far = side - 1 - near;
  if ([solid(near, near), solid(far, near), solid(near, far), solid(far, far)].some(Boolean)) return "whole";
  const last = side - 1;
  const reaches = Array.from({ length: side }, (_, at) => solid(at, 0) || solid(at, last) || solid(0, at) || solid(last, at));
  return reaches.some(Boolean) ? "tight" : "mark";
}
