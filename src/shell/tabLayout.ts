/** What a tab needs: its width with the whole name, as much of it as one is given, and the least it can be read at. */
export type Size = { needs: number; whole: number; least: number };

export const GAP = 2;
/** The strip's own room at each end: a tab's shadow, and its light with the keys, are not cut there (shell.css has the same number). */
export const INSET = 4;
/** How far from an edge with more beyond it a tab is clear of the fade and the arrow (shell.css has the same number). */
export const FADE = 40;

export const total = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0) + GAP * Math.max(0, widths.length - 1);

/** Shares `room` between the tabs: the longest names give way first, and none goes under its least. What does not fit then is scrolled to. */
export function share(sizes: readonly Omit<Size, "needs">[], room: number): number[] {
  const at = (cap: number) => sizes.map(({ whole, least }) => Math.max(least, Math.min(whole, cap)));
  let low = 0;
  let high = Math.max(0, ...sizes.map((size) => size.whole));
  if (total(at(high)) <= room) return at(high);
  for (let step = 0; step < 20; step++) {
    const middle = (low + high) / 2;
    if (total(at(middle)) <= room) low = middle;
    else high = middle;
  }
  return at(low).map(Math.floor);
}

/**
 * What the tabs of a strip are held at after one is closed with the pointer: each as it was, and the one that comes to its place as wide
 * as it, so its X is under the pointer. `tail` is the room they gave up, which keeps a scrolled strip from moving.
 */
export type Held = { keys: string; widths: Record<string, number>; tail: number };

export const keysOf = (tabs: readonly { key: string }[]) => tabs.map((tab) => tab.key).join("\n");

export function heldWithout(tabs: readonly { key: string }[], widths: readonly number[], key: string, tail = 0): Held {
  const at = tabs.findIndex((tab) => tab.key === key);
  const stay = tabs.filter((tab) => tab.key !== key);
  const next = tabs[at + 1]?.key;
  const held = Object.fromEntries(tabs.map((tab, index) => [tab.key, tab.key === next ? widths[at]! : widths[index]!]));
  delete held[key];
  const before = total(widths);
  return { keys: keysOf(stay), widths: held, tail: tail + before - total(Object.values(held)) };
}

/** What a strip shows: how far it is scrolled, how much it can, and how wide it is. */
export type View = { scroll: number; most: number; width: number };

/** Where to scroll so a tab shows clear of the fades, going no further than that. */
export function showing({ scroll, most, width }: View, tab: { left: number; width: number }): number {
  const start = tab.left - FADE;
  const end = tab.left + tab.width + FADE - width;
  // With no room for the tab and both fades, its start shows.
  const to = scroll > start || end > start ? start : Math.max(scroll, end);
  return Math.max(0, Math.min(most, to));
}

/** Where each tab starts in a strip, one after another, and last where one more would. */
export function starts(widths: readonly number[]): number[] {
  const lefts = [INSET];
  for (const width of widths) lefts.push(lefts.at(-1)! + width + GAP);
  return lefts;
}

/** The place in the strip whose start is nearest to `left`: where a tab held there would land. */
export function placeAt(widths: readonly number[], left: number): number {
  const lefts = starts(widths);
  return lefts.reduce((best, start, at) => (Math.abs(start - left) < Math.abs(lefts[best]! - left) ? at : best), 0);
}
