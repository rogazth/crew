let pen: CanvasRenderingContext2D | null = null;
const known = new Map<string, number>();
const listeners = new Set<() => void>();
let fonts = 0;

// A letter measured before its font came is another one's.
document.fonts.addEventListener("loadingdone", () => {
  fonts++;
  known.clear();
  for (const listener of listeners) listener();
});

/** Which fonts there are, for `useSyncExternalStore`: what was measured with others is measured again. */
export const fontsNow = () => fonts;
export function onFonts(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How wide a text is on one line, from a canvas: asking the page would lay out rows that are not drawn. `font`: as CSS writes it. */
export function textWidth(text: string, font: string): number {
  const key = `${font}\n${text}`;
  let width = known.get(key);
  if (width === undefined) {
    // Enough for a long list, and what is measured again costs little.
    if (known.size > 20_000) known.clear();
    pen ??= document.createElement("canvas").getContext("2d")!;
    pen.font = font;
    width = Math.ceil(pen.measureText(text).width) + 1;
    known.set(key, width);
  }
  return width;
}
