import { splitDataUrl } from "./iconUpload";
import type { IconUpload } from "./protocol";

/*
 * A picture made from a few words: the same words always draw the same one. A shape in one ink on its own pale tone, set down in dots, so it is
 * a shape large, and a soft colour small.
 */

const SIDE = 48;
/** How many of the image's own pixels a dot takes. */
const DOT = 4;

/** How dark each dot has to be to be set, in blocks of 8 by 8 (Bayer). */
const DOTS = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17,
  57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

/** Numbers from 0 to 1 that words give, in the same order each time. */
export function numbersOf(words: string): () => number {
  let held = 2166136261;
  for (const letter of words) held = Math.imul(held ^ letter.codePointAt(0)!, 16777619);
  const next = () => {
    held = Math.imul(held ^ (held >>> 15), 2246822507);
    held = Math.imul(held ^ (held >>> 13), 3266489909);
    held ^= held >>> 16;
    return (held >>> 0) / 4294967296;
  };
  // Words that differ in their last letter are still near each other after the first ones.
  for (let turn = 0; turn < 3; turn++) next();
  return next;
}

/** How dark it is at a point, from 0 to 1. */
type Shade = (x: number, y: number) => number;

const SHAPES: ((next: () => number) => Shade)[] = [
  function sun(next) {
    const [cx, cy, r, horizon] = [0.35 + next() * 0.3, 0.38 + next() * 0.2, 0.26 + next() * 0.08, 0.64 + next() * 0.1];
    return (x, y) => {
      if (y > horizon) return 0.55 + (0.54 * (y - horizon)) / (1 - horizon);
      return Math.hypot(x - cx, y - cy) < r ? 0.95 - (0.55 * (y - cy + r)) / (2 * r) : 0.03 + 0.3 * y;
    };
  },
  function hills(next) {
    const [far, near, high] = [next() * 6, next() * 6, 0.08 + next() * 0.06];
    return (x, y) => {
      const [back, front] = [0.45 + high * Math.sin(x * 4 + far), 0.66 + high * Math.sin(x * 5 + near)];
      if (y > front) return 0.75 + 0.4 * (y - front);
      return y > back ? 0.35 + 0.9 * (y - back) : 0.02 + 0.25 * y;
    };
  },
  function ball(next) {
    const [r, light] = [0.33 + next() * 0.05, -0.5 + next() * 0.4];
    return (x, y) => {
      const [dx, dy] = [(x - 0.5) / r, (y - 0.5) / r];
      const out = dx * dx + dy * dy;
      return out > 1 ? 0.03 + 0.1 * y : 0.95 - 0.85 * Math.max(0, dx * light - dy * 0.6 + Math.sqrt(1 - out) * 0.65);
    };
  },
  function waves(next) {
    const [from, many, lean] = [next() * 6, 1.6 + next() * 1.2, next() * 0.8];
    return (x, y) => 0.5 + 0.45 * Math.sin((y + lean * x) * many * 6.28 + Math.sin(x * 5 + from) * 1.1);
  },
  function moon(next) {
    const [cx, cut] = [0.5 + next() * 0.1, 0.16 + next() * 0.08];
    return (x, y) => {
      const lit = Math.hypot(x - cx - cut, y - 0.45 + cut * 0.6) < 0.276;
      return Math.hypot(x - cx, y - 0.45) < 0.3 && !lit ? 0.95 - 0.3 * y : 0.03 + 0.35 * y * y;
    };
  },
  function rings(next) {
    const [cx, cy] = [next() * 0.4, 0.7 + next() * 0.4];
    return (x, y) => {
      const out = Math.hypot(x - cx, y - cy);
      return 0.5 + 0.48 * Math.sin(out * 17) * (1 - out * 0.35);
    };
  },
];

/** What its ink is, and which shape. */
function lookOf(words: string) {
  const next = numbersOf(words);
  return { hue: Math.floor(next() * 360), shape: Math.floor(next() * SHAPES.length), next };
}

/** The dots that are set, line by line. */
export function dotsOf(words: string): { hue: number; set: boolean[] } {
  const { hue, shape, next } = lookOf(words);
  const shade = SHAPES[shape]!(next);
  const set = Array.from({ length: SIDE * SIDE }, (_, at) => {
    const [x, y] = [at % SIDE, Math.floor(at / SIDE)];
    return shade((x + 0.5) / SIDE, (y + 0.5) / SIDE) > (DOTS[(y % 8) * 8 + (x % 8)]! + 0.5) / 64;
  });
  return { hue, set };
}

const SHOWN = 4;

/** Pictures to pick from, for a name: its own first, then others, no two of a hand alike. `deal`: which hand. */
export function handOf(name: string, deal: number): string[] {
  const seed = name.trim().toLowerCase();
  const hand: string[] = deal === 0 ? [seed] : [];
  for (let at = deal * 40 + 1; hand.length < SHOWN; at++) {
    const words = `${seed} ${at}`;
    const { hue, shape } = lookOf(words);
    const alike = hand.map(lookOf).some((other) => other.shape === shape || Math.abs(((hue - other.hue + 540) % 360) - 180) < 40);
    // Were none to be found, the last ones it tried will do.
    if (!alike || at % 40 > 36) hand.push(words);
  }
  return hand;
}

const drawn = new Map<string, string>();

/** The picture some words make, as a data URL. */
export function drawnPicture(words: string): string {
  const seed = words.trim().toLowerCase();
  const held = drawn.get(seed);
  if (held !== undefined) return held;
  const { hue, set } = dotsOf(seed);
  const canvas = Object.assign(document.createElement("canvas"), { width: SIDE * DOT, height: SIDE * DOT });
  const pen = canvas.getContext("2d");
  if (!pen) return "";
  pen.fillStyle = `oklch(0.93 0.035 ${hue})`;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = `oklch(0.52 0.13 ${(hue + 20) % 360})`;
  set.forEach((on, at) => on && pen.fillRect((at % SIDE) * DOT, Math.floor(at / SIDE) * DOT, DOT, DOT));
  const url = canvas.toDataURL("image/png");
  // A name being typed makes one at each pause: only the last ones are kept.
  if (drawn.size > 60) drawn.delete(drawn.keys().next().value!);
  drawn.set(seed, url);
  return url;
}

/** The same, as a machine keeps it. */
export const drawnUpload = (words: string): IconUpload => splitDataUrl(drawnPicture(words), "image/png")!;
