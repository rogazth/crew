/** How long what a chat starts with takes to its place: the composer, from the middle of a new session's page, or the face of a bot just made. */
export const MOVE = { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

export type FootMove = {
  /** The page is laid out another way now: takes the foot there from where it was. */
  go: () => void;
  stop: () => void;
};

/** Knows where the foot of a chat is, however the page changes size, so that it can be moved from there. */
export function footMove(chat: HTMLElement): FootMove {
  const foot = chat.querySelector<HTMLElement>(".chat-foot")!;
  let top = foot.offsetTop;
  const watch = new ResizeObserver(() => (top = foot.offsetTop));
  watch.observe(chat);
  watch.observe(foot);
  return {
    go: () => {
      const by = top - foot.offsetTop;
      if (by === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      foot.animate({ transform: [`translateY(${by}px)`, "none"] }, MOVE);
      // What is said shows as the foot leaves its place.
      chat.querySelector(".talk")?.animate({ opacity: [0, 1] }, MOVE);
    },
    stop: () => watch.disconnect(),
  };
}
