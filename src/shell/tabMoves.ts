import { calm, ease } from "./glide";
import { GAP, INSET } from "./tabLayout";

export const LAND_MS = 200;

/** A strip's tabs and its New tab button, on the page. */
export type Row = { list: HTMLElement; plus: HTMLElement };
export const rowIn = (within: HTMLElement): Row => ({ list: within.querySelector<HTMLElement>(".win-tabs")!, plus: within.querySelector<HTMLElement>(".win-tabs-new")! });
export const tabsOf = (list: HTMLElement) => [...list.children] as HTMLElement[];

type Where = { tabs: Map<string, DOMRect>; plus: number };

export const whereIs = ({ list, plus }: Row): Where => ({
  tabs: new Map(tabsOf(list).map((tab) => [tab.dataset.tab!, tab.getBoundingClientRect()])),
  plus: plus.getBoundingClientRect().left,
});

/** Once drawn, moves a strip's tabs from where they were seen to where they are. The one that was dropped, `landed`, starts as wide as it was held. */
export function goOn({ list, plus }: Row, before: Where, landed?: { tab: HTMLElement; width: number }): Animation[] {
  const timing = { duration: calm() ? 0 : LAND_MS, easing: ease() };
  const moves: Animation[] = [];
  const now = tabsOf(list).map((tab) => ({ tab, width: tab.offsetWidth }));
  const plusBy = before.plus - plus.getBoundingClientRect().left;
  // Where the next tab starts with the widths there were: they change on the way, and those after go with them.
  let next = list.getBoundingClientRect().left - list.scrollLeft + INSET;
  for (const { tab, width } of now) {
    const was = tab === landed?.tab ? undefined : before.tabs.get(tab.dataset.tab!);
    const first = tab === landed?.tab ? landed.width : (was?.width ?? width);
    const by = was ? was.left - next : 0;
    if (tab !== landed?.tab && !was) moves.push(tab.animate({ opacity: [0, 1] }, timing));
    else if (Math.abs(by) > 0.1 || first !== width)
      moves.push(tab.animate({ width: [`${first}px`, `${width}px`], transform: [`translateX(${by}px)`, "translateX(0)"] }, timing));
    next += first + GAP;
  }
  if (Math.abs(plusBy) > 0.1) moves.push(plus.animate({ transform: [`translateX(${plusBy}px)`, "translateX(0)"] }, timing));
  return moves;
}
