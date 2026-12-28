import { matches, PHONE } from "../../lib/media";

/** The palette's list in numbers, so its light and its height are known without measuring anything. PaletteRow.tsx, PaletteTile.tsx and PaletteList.tsx draw them. */
export const ROW = matches(PHONE) ? 44 : 40;
export const TILE = 80;
export const LABEL = 28;
const GAP = 4;
/** Around the whole list. */
export const EDGE = 4;

/** How many tiles are beside each other. On a phone four, but five are in one line: the last would be alone in the next. A few are no wider than five. */
export const colsFor = (tiles: number) => (matches(PHONE) ? (tiles === 5 ? 5 : 4) : Math.max(5, tiles));

/** Where each row of the list starts, group after group, and how high it all is. The first group is of tiles when there are `cols`. */
export function measure(groups: readonly { label: string | null; items: readonly unknown[] }[], cols = 0) {
  const tops: number[] = [];
  let at = EDGE;
  groups.forEach(({ label, items }, group) => {
    if (group > 0) at += GAP;
    if (label) at += LABEL;
    const [beside, height] = group === 0 && cols > 0 ? [cols, TILE] : [1, ROW];
    items.forEach((_, item) => tops.push(at + Math.floor(item / beside) * height));
    at += Math.ceil(items.length / beside) * height;
  });
  return { tops, height: at + EDGE };
}

/** The id of a row on the page, by its key. */
export const rowId = (listId: string, key: string) => `${listId}-${key}`;
