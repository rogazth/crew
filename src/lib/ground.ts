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
