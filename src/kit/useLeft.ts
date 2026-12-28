import { useLayoutEffect, type RefObject } from "react";
import { downOf, keepDown } from "../lib/left";

/** What the person does to go somewhere else in it. */
const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"];

/** What comes this soon is the page being put together again, and not what grows over a reader: a picture, a diagram in the place of its source. */
const COMING_MS = 300;

/**
 * Keeps how far down a page is by what it is `of`, and is there again before it is painted when it is come back to. Rows that come later may leave it
 * short: it goes on as they do, until it gets there or the person takes it. From then on what grows over what is seen is Chromium's to hold.
 */
export function useLeft(at: RefObject<HTMLElement | null>, of: string | undefined) {
  useLayoutEffect(() => {
    const page = at.current;
    if (!page || of === undefined) return;
    const down = downOf(of);
    const since = performance.now();
    let there = false;
    let tall = 0;
    let going = true;
    const stop = () => {
      going = false;
      sized.disconnect();
    };
    const go = () => {
      page.scrollTo(0, down);
      // Half a pixel may be lost where a pixel of the page is not one of the screen.
      there = Math.abs(page.scrollTop - down) < 1;
      tall = page.scrollHeight;
    };
    const isDone = () => there && performance.now() - since > COMING_MS;
    // Each time what is in it changes, before that is painted.
    const sized = new ResizeObserver(() => (isDone() ? stop() : go()));
    for (const child of page.children) sized.observe(child);
    go();
    if (down === 0) stop();
    const keep = () => {
      // Gone from there with nothing new in it, it was taken somewhere else.
      if (going && (isDone() || (there && page.scrollHeight === tall && Math.abs(page.scrollTop - down) >= 1))) stop();
      // Short of it, where it stands is not where it was left.
      if (!going) keepDown(of, page.scrollTop);
    };
    const heard = new AbortController();
    page.addEventListener("scroll", keep, { passive: true, signal: heard.signal });
    for (const hand of HANDS) page.addEventListener(hand, stop, { passive: true, signal: heard.signal });
    return () => {
      sized.disconnect();
      heard.abort();
    };
  }, [at, of]);
}
