import { useState, type RefCallback } from "react";

/** How many more than fit are drawn on each side. */
const MORE = 12;

/**
 * Which rows of a long list are drawn: those in sight and a few more. Every row is `height` high, and `watch` is the ref of what scrolls. `start`: how
 * far down it is when it first shows. It is drawn again only when it has moved by a few rows.
 */
export function useRows(count: number, height: number, start = 0) {
  const [seen, setSeen] = useState({ first: Math.floor(start / height), fit: 40 });
  const [down] = useState(start);
  const watch: RefCallback<HTMLElement> = (box) => {
    if (!box) return;
    if (down) box.scrollTop = down;
    const read = () => {
      const first = Math.floor(box.scrollTop / height);
      const fit = Math.ceil(box.clientHeight / height) + 1;
      setSeen((held) => (Math.abs(first - held.first) < MORE / 2 && fit === held.fit ? held : { first, fit }));
    };
    read();
    const sized = new ResizeObserver(read);
    sized.observe(box);
    box.addEventListener("scroll", read, { passive: true });
    return () => {
      sized.disconnect();
      box.removeEventListener("scroll", read);
    };
  };
  const to = Math.min(count, seen.first + seen.fit + MORE);
  return { watch, from: Math.max(0, Math.min(seen.first - MORE, to - seen.fit - MORE)), to };
}

/** Scrolls as little as it takes for a row to be in sight, or puts it in the middle when it was far. */
export function showRow(box: HTMLElement, row: number, height: number) {
  const top = row * height;
  const [start, end] = [box.scrollTop, box.scrollTop + box.clientHeight];
  if (top >= start && top + height <= end) return;
  const far = top < start - box.clientHeight || top > end + box.clientHeight;
  box.scrollTop = far ? top - (box.clientHeight - height) / 2 : top < start ? top : top + height - box.clientHeight;
}
