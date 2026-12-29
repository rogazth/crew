import { useState, type RefCallback } from "react";
import { PHONE } from "../lib/media";
import { useMedia } from "./useMedia";

/** How high a line of lines.css is: under a thumb, as high as anything that is pressed. */
export const useLineHeight = () => (useMedia(PHONE) ? 44 : 28);

/** How many more than fit are drawn on each side. */
const MORE = 12;

/** What scrolls a list: itself, or on a phone the page it is in (ListedPage). */
export const scrollerOf = (list: HTMLElement): HTMLElement => list.closest<HTMLElement>("[data-scrolls]") ?? list;
/** How far down its scroller the list starts. */
export const overList = (list: HTMLElement) => (scrollerOf(list) === list ? 0 : list.offsetTop);

/**
 * Which rows of a long list are drawn: those in sight and a few more. Every row is `height` high, and `watch` is the ref of the list. `start`: how
 * far down it is when it first shows. `tops`: where each one is, when there is room between some of them. It is drawn again only when it has moved by
 * a few rows.
 */
export function useRows(count: number, height: number, start = 0, tops?: readonly number[]) {
  const [seen, setSeen] = useState({ first: Math.floor(start / height), fit: 40 });
  const [down] = useState(start);
  const watch: RefCallback<HTMLElement> = (list) => {
    if (!list) return;
    const box = scrollerOf(list);
    // With what is over it in the same scroll, it does not go from under a field that is being typed in.
    if (box === list ? down : !box.contains(document.activeElement)) box.scrollTop = down;
    const read = () => {
      const first = Math.max(0, Math.floor((box.scrollTop - overList(list)) / height));
      const fit = Math.ceil(box.clientHeight / height) + 1;
      setSeen((held) => (Math.abs(first - held.first) < MORE / 2 && fit === held.fit ? held : { first, fit }));
    };
    read();
    const sized = new ResizeObserver(read);
    // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- it is: the ref answers what stops it
    sized.observe(box);
    box.addEventListener("scroll", read, { passive: true });
    return () => {
      sized.disconnect();
      box.removeEventListener("scroll", read);
    };
  };
  // With room between them, as many rows down are fewer of them.
  const first = tops ? rowAt(tops, seen.first * height) : seen.first;
  const to = Math.min(count, first + seen.fit + MORE);
  return { watch, from: Math.max(0, Math.min(first - MORE, to - seen.fit - MORE)), to };
}

/** Where each row starts when some have room over them, and at the end how high it all is. */
export function topsOf<Row>(rows: readonly Row[], height: number, over: (row: Row, before: Row) => number): number[] {
  const tops = [0];
  rows.forEach((_, at) => tops.push(tops[at]! + height + (rows[at + 1] === undefined ? 0 : over(rows[at + 1]!, rows[at]!))));
  return tops;
}

/** The last one that starts there or before. */
function rowAt(tops: readonly number[], down: number): number {
  let [low, high] = [0, tops.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tops[middle]! <= down) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Scrolls as little as it takes for a row to be in sight, or puts it in the middle when it was far. */
export const showRow = (list: HTMLElement, row: number, height: number) => showAt(list, row * height, height);

export function showAt(list: HTMLElement, at: number, height: number) {
  const box = scrollerOf(list);
  const top = at + overList(list);
  const [start, end] = [box.scrollTop, box.scrollTop + box.clientHeight];
  if (top >= start && top + height <= end) return;
  const far = top < start - box.clientHeight || top > end + box.clientHeight;
  box.scrollTop = far ? top - (box.clientHeight - height) / 2 : top < start ? top : top + height - box.clientHeight;
}

/** The room over a row: what is under one chat, or one file, ends there. `head`: it is the title of a part; `under`: it is of the one over it. */
export const roomOver = (row: { head: boolean; under: boolean }, before: { head: boolean; under: boolean }) => (row.head ? 16 : before.under && !row.under ? 8 : 0);
