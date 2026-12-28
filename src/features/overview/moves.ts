import { useLayoutEffect, useRef } from "react";

const MOVE = { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/** Cards that make room for another go to their new place in one movement. `order`: how they are laid out, as one word. */
export function useMoves(order: string) {
  const grid = useRef<HTMLDivElement>(null);
  const was = useRef(new Map<string, { left: number; top: number }>());
  useLayoutEffect(() => {
    const cards = [...(grid.current?.children ?? [])] as HTMLElement[];
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = new Map(cards.map((card) => [card.dataset.card!, { left: card.offsetLeft, top: card.offsetTop }]));
    for (const card of cards) {
      const [from, to] = [was.current.get(card.dataset.card!), now.get(card.dataset.card!)!];
      if (!still && from && (from.left !== to.left || from.top !== to.top)) card.animate({ transform: [`translate(${from.left - to.left}px, ${from.top - to.top}px)`, "none"] }, MOVE);
    }
    was.current = now;
  }, [order]);
  return grid;
}
