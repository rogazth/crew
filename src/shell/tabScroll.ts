import { useLayoutEffect, useRef } from "react";
import { glide } from "./glide";
import { FADE, showing } from "./tabLayout";

const SCROLL_MS = 160;

/** Where each strip that is scrolling goes, and what ends it. */
const gliding = new WeakMap<HTMLElement, { to: () => number; stop: () => void }>();

const mostOf = (list: HTMLElement) => list.scrollWidth - list.clientWidth;

function stop(list: HTMLElement) {
  gliding.get(list)?.stop();
  gliding.delete(list);
}

/** `to` is asked on each frame: the strip may change under it. */
function go(list: HTMLElement, to: () => number) {
  stop(list);
  const from = list.scrollLeft;
  if (Math.abs(to() - from) < 1) return;
  gliding.set(list, {
    to,
    stop: glide(
      SCROLL_MS,
      (at) => {
        list.scrollLeft = from + (to() - from) * at;
      },
      () => gliding.delete(list),
    ),
  });
}

/** Leaves the strip where it was going, now. */
export function endScroll(list: HTMLElement) {
  const under = gliding.get(list);
  if (!under) return;
  stop(list);
  list.scrollLeft = under.to();
}

/** Scrolls about a page, keeping in sight what is at the edge. */
export function turnPage(list: HTMLElement, by: 1 | -1) {
  scrollBy(list, by * Math.max(FADE, list.clientWidth - 2 * FADE));
}

function scrollBy(list: HTMLElement, by: number) {
  const to = Math.max(0, Math.min(mostOf(list), (gliding.get(list)?.to() ?? list.scrollLeft) + by));
  go(list, () => to);
}

const openTabOf = (list: HTMLElement) => list.querySelector<HTMLElement>("[data-tab]:has([aria-selected=true])");

/** Where the strip goes to show its open tab, from `scroll`. */
function toOpen(list: HTMLElement, scroll: number): number {
  const tab = openTabOf(list);
  if (!tab) return scroll;
  return showing({ scroll, most: mostOf(list), width: list.clientWidth }, { left: tab.offsetLeft, width: tab.offsetWidth });
}

const showsOpen = (list: HTMLElement) => Math.abs(toOpen(list, list.scrollLeft) - list.scrollLeft) < 1;

/**
 * Keeps a strip's open tab in sight: it scrolls to it when another is opened, and stays with it when the strip or its tabs change size,
 * unless the person scrolled away. While `still` it waits. Nothing of this draws.
 */
export function useTabScroll(active: string, widths: string, still: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef("");
  const seen = useRef(true);

  useLayoutEffect(() => {
    const list = ref.current!;
    const follow = () => {
      if (seen.current && !gliding.has(list)) list.scrollLeft = toOpen(list, list.scrollLeft);
    };
    const scrolled = () => {
      if (!gliding.has(list)) seen.current = showsOpen(list);
    };
    const wheel = (event: WheelEvent) => {
      if (mostOf(list) <= 0 || event.ctrlKey) return;
      // Sideways the browser scrolls it. A wheel that only goes up and down scrolls it too.
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) stop(list);
      else scrollBy(list, event.deltaY);
    };
    const watch = new ResizeObserver(follow);
    watch.observe(list);
    list.addEventListener("scroll", scrolled, { passive: true });
    list.addEventListener("wheel", wheel, { passive: true });
    return () => {
      stop(list);
      watch.disconnect();
      list.removeEventListener("scroll", scrolled);
      list.removeEventListener("wheel", wheel);
    };
  }, []);

  useLayoutEffect(() => {
    if (still) return;
    const list = ref.current!;
    const first = last.current === "";
    const opened = last.current !== active;
    last.current = active;
    if (opened) seen.current = true;
    if (opened && !first) {
      const from = list.scrollLeft;
      go(list, () => toOpen(list, from));
    } else if (seen.current && !gliding.has(list)) list.scrollLeft = toOpen(list, list.scrollLeft);
  }, [active, widths, still]);

  return ref;
}
