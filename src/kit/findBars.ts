/** The find bars on screen, each with the way it goes from one match to the next: the window's keys do it too, wherever the focus is. */
const bars = new Map<Element, (by: 1 | -1) => void>();
const heard = new Set<() => void>();
const tell = () => heard.forEach((hear) => hear());

/** While a bar is there. The answer ends it. */
export function holdBar(bar: Element, step: (by: 1 | -1) => void): () => void {
  bars.set(bar, step);
  tell();
  return () => {
    bars.delete(bar);
    tell();
  };
}

/** The step of the bar that can be seen and `is` the one. */
export const stepOf = (is: (bar: Element) => boolean): ((by: 1 | -1) => void) | undefined =>
  [...bars].find(([bar]) => is(bar) && bar.checkVisibility({ visibilityProperty: true }))?.[1];

/** Hears a bar come or go. */
export function onBars(hear: () => void): () => void {
  heard.add(hear);
  return () => heard.delete(hear);
}
