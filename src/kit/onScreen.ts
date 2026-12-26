/** Runs `start` while the element is on screen, and what it answers when it no longer is: a page on a side that is closed is drawn, but not seen. */
export function onScreen(element: Element, start: () => () => void): () => void {
  let stop: (() => void) | null = null;
  const watch = new IntersectionObserver((seen) => {
    const on = seen.at(-1)!.isIntersecting;
    if (on === Boolean(stop)) return;
    stop?.();
    stop = on ? start() : null;
  });
  watch.observe(element);
  return () => {
    watch.disconnect();
    stop?.();
  };
}
