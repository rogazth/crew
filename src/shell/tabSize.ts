import { useSyncExternalStore } from "react";
import type { Size } from "./tabLayout";

/** As TabStrip.tsx draws a tab: its icon and the room around it, then the name, then its end (`pr-*`). */
const LEAD = 10 + 16 + 6;
const END = 10;
/** The X, and no more: every tab has the room, so none changes width as it is opened, looked at or has a light. */
const END_WITH_X = 20;
/** No name takes more than this, and none is cut under its first letters. */
const WIDEST = 320;
const LETTERS = 8;

const FONT = '400 13.5px "Hanken Grotesk Variable"';

let pen: CanvasRenderingContext2D | null = null;
const known = new Map<string, number>();
/** How many times fonts came in. Each script is a file of its own, loaded when a name first uses it. */
let fonts = 0;
const listeners = new Set<() => void>();
document.fonts.addEventListener("loadingdone", () => {
  fonts++;
  known.clear();
  for (const listener of listeners) listener();
});

/** A text's width, from a canvas: asking the page would lay it out for each tab. */
function widthOf(text: string): number {
  let width = known.get(text);
  if (width === undefined) {
    pen ??= document.createElement("canvas").getContext("2d")!;
    pen.font = FONT;
    width = Math.ceil(pen.measureText(text).width) + 1;
    known.set(text, width);
  }
  return width;
}

type Measure = (name: string, closable: boolean) => Size;

const measure = (name: string, closable: boolean): Size => {
  const around = LEAD + (closable ? END_WITH_X : END);
  const needs = around + widthOf(name);
  const whole = Math.min(WIDEST, needs);
  const short = name.length > LETTERS + 1 ? `${name.slice(0, LETTERS).trimEnd()}…` : name;
  return { needs, whole, least: Math.min(whole, around + widthOf(short)) };
};

let held: { fonts: number; measure: Measure } = { fonts, measure };

/** Measures a tab. It is another function once more of the font is in, so what was measured before is measured again. */
export function useMeasure(): Measure {
  return useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    () => {
      if (held.fonts !== fonts) held = { fonts, measure: (name, closable) => measure(name, closable) };
      return held.measure;
    },
  );
}
