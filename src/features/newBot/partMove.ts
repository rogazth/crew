const MOVE = { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

const partsIn = (column: HTMLElement) => [...column.querySelectorAll<HTMLElement>("[data-part], [data-foot]")];

export type PartMove = {
  /** The page has more in it now, or less: takes each part to its place from where it was. One that was not there shows. */
  go: () => void;
  stop: () => void;
};

/** Knows where each part of a column is, however it changes size, so that they can be moved from there. */
export function partMove(column: HTMLElement): PartMove {
  let tops = new Map<HTMLElement, number>();
  const look = () => (tops = new Map(partsIn(column).map((part) => [part, part.offsetTop])));
  const watch = new ResizeObserver(look);
  watch.observe(column);
  look();
  return {
    go: () => {
      const before = tops;
      look();
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      for (const [part, top] of tops) {
        const by = (before.get(part) ?? top) - top;
        if (!before.has(part)) part.animate({ opacity: [0, 1] }, MOVE);
        else if (by) part.animate({ transform: [`translateY(${by}px)`, "none"] }, MOVE);
      }
    },
    stop: () => watch.disconnect(),
  };
}
