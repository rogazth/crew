import { matches, PHONE } from "../../lib/media";

/** The palette's list in numbers, so its light and its height are known without measuring anything. PaletteRow.tsx and PaletteList.tsx draw them. */
export const ROW = matches(PHONE) ? 44 : 40;
export const LABEL = 28;
const GAP = 4;
/** Around the whole list. */
const EDGE = 4;

/** Where each row of the list starts, group after group, and how high it all is. */
export function measure(groups: readonly { label: string | null; items: readonly unknown[] }[]) {
  const tops: number[] = [];
  let at = EDGE;
  groups.forEach(({ label, items }, group) => {
    if (group > 0) at += GAP;
    if (label) at += LABEL;
    for (let row = 0; row < items.length; row++, at += ROW) tops.push(at);
  });
  return { tops, height: at + EDGE };
}

/** The id of a row on the page, by its key. */
export const rowId = (listId: string, key: string) => `${listId}-${key}`;
