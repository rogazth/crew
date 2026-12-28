type Dir = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
const isDir = (key: string): key is Dir => /^Arrow(Up|Down|Left|Right)$/.test(key);

/** All that can be pressed there. */
export const stopsIn = (cards: Element): HTMLElement[] => [...cards.querySelectorAll<HTMLElement>("[data-stop]:not(:disabled)")];

/** A row of buttons over the cards: sideways one stays in it, or out of it. */
const barOf = (stop: Element) => stop.closest("[role=toolbar]");

/** The nearest one that way: first the next line, and in it the closest across. A list that scrolls has more than shows: that is where it goes on. */
export function stopFrom(cards: Element, from: HTMLElement, key: string): HTMLElement | null {
  if (!isDir(key)) return null;
  // Down from the buttons is the first of the cards, whichever button it was.
  if (key === "ArrowDown" && barOf(from)) return stopsIn(cards).find((stop) => !barOf(stop) && !stop.closest("header")) ?? null;
  const here = from.getBoundingClientRect();
  const [upright, by] = [key === "ArrowUp" || key === "ArrowDown", key === "ArrowDown" || key === "ArrowRight" ? 1 : -1];
  const list = from.closest("[data-list]");
  let best: HTMLElement | null = null;
  let least = Infinity;
  for (const stop of stopsIn(cards)) {
    if (stop === from || (!upright && barOf(stop) !== barOf(from))) continue;
    const box = stop.getBoundingClientRect();
    const far = upright ? (box.top + box.bottom - here.top - here.bottom) * by : (by > 0 ? box.left - here.right : here.left - box.right);
    const aside = upright ? Math.max(0, box.left - here.right, here.left - box.right) + Math.abs(box.left - here.left) / 100 : Math.abs(box.top + box.bottom - here.top - here.bottom);
    if (upright ? far <= 8 : far < 0) continue;
    const score = (upright && list && stop.closest("[data-list]") !== list ? 1e5 : 0) + (upright ? far + aside * 4 : far + aside * 8);
    if (score < least) [best, least] = [stop, score];
  }
  return best;
}
