import type { KeyboardEvent } from "react";

/** The arrows go through what is laid out in rows, `[data-cover]`s: across in order, and up and down to the nearest of the next row. With ⇧ too: what they pass may be chosen. */
export function arrowGrid(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-cover]")];
  const at = all.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const { key } = event;
  let next: HTMLElement | undefined;
  if (key === "ArrowLeft") next = all[at - 1];
  else if (key === "ArrowRight") next = all[at + 1];
  else if (key === "Home") next = all[0];
  else if (key === "End") next = all.at(-1);
  else if (key === "ArrowDown" || key === "ArrowUp") next = nearest(all, at, key === "ArrowDown" ? 1 : -1);
  else return;
  event.preventDefault();
  next?.focus();
}

/** Of the row under it, or over it, the one closest across. */
function nearest(all: readonly HTMLElement[], at: number, by: 1 | -1): HTMLElement | undefined {
  const from = all[at]!.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let [row, across] = [0, Infinity];
  for (let next = at + by; next >= 0 && next < all.length; next += by) {
    const box = all[next]!.getBoundingClientRect();
    if (Math.abs(box.top - from.top) < 4) continue;
    if (best && Math.abs(box.top - row) >= 4) break;
    const off = Math.abs(box.left - from.left);
    if (off < across) [best, row, across] = [all[next], box.top, off];
  }
  return best;
}
