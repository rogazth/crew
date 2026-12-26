import { useState, type RefCallback } from "react";

type Say = (near: boolean) => void;
type Watch = { observer: IntersectionObserver; heard: Map<Element, Set<Say>> };

/** This long before it is on screen. */
const AHEAD = "600px 0px";
const watches = new WeakMap<Element, Watch>();

/** What it scrolls in: a margin is only counted from there, since the window cuts whatever is past its edges. */
function scrollerOf(element: Element): Element {
  let at = element.parentElement;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
  return at ?? document.documentElement;
}

function watchIn(scroller: Element): Watch {
  const heard: Watch["heard"] = new Map();
  const tell = (seen: IntersectionObserverEntry[]) => seen.forEach(({ target, isIntersecting }) => heard.get(target)?.forEach((say) => say(isIntersecting)));
  const watch = { heard, observer: new IntersectionObserver(tell, { root: scroller, rootMargin: AHEAD }) };
  watches.set(scroller, watch);
  return watch;
}

/**
 * Tells whether an element is near the screen, for as long as it is asked. One observer is enough for all that scrolls together. What is in a
 * row that is laid out only near the screen is nowhere until then, so it is the row that is seen coming.
 */
function whileNear(element: Element, say: Say, alone: boolean): () => void {
  const scroller = scrollerOf(element);
  const { observer, heard } = watches.get(scroller) ?? watchIn(scroller);
  const seen = alone ? element : (element.closest("[data-row]") ?? element);
  const all = heard.get(seen) ?? new Set();
  heard.set(seen, all.add(say));
  // Asked again, it says again how it is, for the one that came now.
  observer.unobserve(seen);
  observer.observe(seen);
  return () => {
    all.delete(say);
    if (all.size > 0) return;
    observer.unobserve(seen);
    heard.delete(seen);
  };
}

/**
 * Whether something is on screen or a scroll away from it, for what is only worth having then. `alone`: it is watched itself and not by its row,
 * for what is many to a row and costs while it is held: it is then told late of one in a row not laid out yet.
 */
export function useNear(alone = false): [near: boolean, ref: RefCallback<Element>] {
  const [near, setNear] = useState(false);
  const ref = (element: Element | null) => (element ? whileNear(element, setNear, alone) : undefined);
  return [near, ref];
}
