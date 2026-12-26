import type { PointerEvent as Press } from "react";
import { pull, type Held } from "./pull";

/** How far up or down the row goes before it moves: a pull to a side is still a click on it. */
const PULL = 5;
/** Held this near an end of a list that scrolls, it scrolls. */
const EDGE = 24;
const LAND_MS = 200;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Starts putting a list in order by dragging one of its rows, on the row's `onPointerDown`. The rows are the `[data-sortable]` ones
 * beside it, all as high. The held row follows the pointer and the others make room; nothing draws until it lands, and then
 * `onDrop` hears where from and where to, counting only those rows. Escape puts it back.
 */
export function reorder(event: Press<HTMLElement>, onDrop: (from: number, to: number) => void) {
  const row = event.currentTarget;
  const y = event.clientY;
  pull(event, row, () => lift(row, y, onDrop));
}

function lift(row: HTMLElement, y: number, onDrop: (from: number, to: number) => void): Held {
  const list = row.parentElement!;
  const rows = [...list.querySelectorAll<HTMLElement>(":scope > [data-sortable]")];
  const from = rows.indexOf(row);
  const height = row.offsetHeight;
  const start = y + list.scrollTop;
  let to = from;
  let held = false;
  let at = { x: 0, y };

  const place = (by: number) => {
    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(by / height)));
    row.style.transform = `translateY(${by}px)`;
    rows.forEach((other, index) => {
      if (other === row) return;
      const steps = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
      other.style.transform = steps ? `translateY(${steps * height}px)` : "";
    });
  };

  const move = (x: number, y: number) => {
    at = { x, y };
    const by = y + list.scrollTop - start;
    if (!held) {
      if (Math.abs(by) < PULL) return;
      held = true;
      list.dataset.sorting = "";
      row.dataset.held = "";
    }
    const { top, bottom } = list.getBoundingClientRect();
    if (y > bottom - EDGE) list.scrollTop += 8;
    if (y < top + EDGE) list.scrollTop -= 8;
    place(Math.max(-from * height, Math.min((rows.length - 1 - from) * height, by)));
  };

  const land = (drop: boolean) => {
    if (!held) {
      // `pull` keeps the release's own click from the row.
      if (drop && row.contains(document.elementFromPoint(at.x, at.y))) row.click();
      return;
    }
    delete row.dataset.held;
    place(drop ? (to - from) * height : 0);
    setTimeout(
      () => {
        delete list.dataset.sorting;
        for (const other of rows) other.style.transform = "";
        if (to !== from) onDrop(from, to);
      },
      calm() ? 0 : LAND_MS,
    );
  };

  return { to: move, land };
}
