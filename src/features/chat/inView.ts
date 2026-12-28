import { onScreen } from "../../kit/onScreen";

/** Runs `start` while the chat can be seen, and what it answers when it no longer can: the list of a phone, or Settings, goes over it and leaves it as it was, inert. */
export function inView(page: Element, start: () => () => void): () => void {
  return onScreen(page, () => {
    const side = page.closest("main, aside");
    let stop: (() => void) | null = null;
    const look = () => {
      const seen = !side?.hasAttribute("inert");
      if (seen === Boolean(stop)) return;
      stop?.();
      stop = seen ? start() : null;
    };
    const watch = new MutationObserver(look);
    if (side) watch.observe(side, { attributeFilter: ["inert"] });
    look();
    return () => {
      watch.disconnect();
      stop?.();
    };
  });
}
