import type { PointerEvent as Press } from "react";
import { flushSync } from "react-dom";
import { scrollAtEdge } from "./edge";
import { pull, type Held } from "./pull";

/** How far up or down the row goes before it moves: a pull to a side is still a click on it. */
const PULL = 5;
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
  // From one row to the next, with the gap between them.
  const height = rows.length > 1 ? rows[1]!.offsetTop - rows[0]!.offsetTop : row.offsetHeight;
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
    place(Math.max(-from * height, Math.min((rows.length - 1 - from) * height, by)));
  };

  // On each frame, not on each move: the list may be scrolling under a pointer that is still.
  let then = performance.now();
  let next = 0;
  const step = (now: number) => {
    next = requestAnimationFrame(step);
    if (held && scrollAtEdge(list, "y", at.y, now - then)) move(at.x, at.y);
    then = now;
  };
  next = requestAnimationFrame(step);

  const land = (drop: boolean) => {
    cancelAnimationFrame(next);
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
        if (to !== from) put(row, () => onDrop(from, to));
      },
      calm() ? 0 : LAND_MS,
    );
  };

  return { to: move, land };
}

/** Draws what `change` does with a row that has its menu's light. The menu knows the lit one by its place, and a moment later finds another
 *  there: focused anew, before that is seen, it hears which one it is. */
function put(row: HTMLElement, change: () => void) {
  const lost = new MutationObserver(() => {
    if (row.hasAttribute("data-highlighted")) return;
    lost.disconnect();
    row.blur();
    row.focus({ preventScroll: true });
  });
  lost.observe(row, { attributeFilter: ["data-highlighted"] });
  setTimeout(() => lost.disconnect(), LAND_MS);
  flushSync(change);
  row.focus({ preventScroll: true });
}

/** Puts one of its rows elsewhere without a drag, with the keys: `change` says it to the state, and each row glides from where it was. The one moved keeps the focus. */
export function step(row: HTMLElement, change: () => void) {
  const list = row.parentElement!;
  const rows = [...list.querySelectorAll<HTMLElement>(":scope > [data-sortable]")];
  const was = rows.map((one) => one.offsetTop);
  put(row, change);
  row.scrollIntoView({ block: "nearest" });
  if (calm()) return;
  const easing = getComputedStyle(row).getPropertyValue("--ease");
  rows.forEach((one, at) => {
    const by = was[at]! - one.offsetTop;
    if (by) one.animate({ transform: [`translateY(${by}px)`, "none"] }, { duration: LAND_MS, easing });
  });
}
