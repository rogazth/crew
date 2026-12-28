import { Icon } from "./Icon";

/** Says that a row of a list is dragged (reorder.ts), while the light or the drag is on it. It hangs in the row's own margin: no room is kept for
 *  it and nothing moves as it comes. The row is an ITEM (popup.ts), and all of it is dragged. */
export const RowGrip = () => (
  <Icon name="grip" size={14} className="pointer-events-none absolute left-[-2px] text-t3 opacity-0 transition-opacity duration-120 group-data-held/item:opacity-100 group-data-highlighted/item:opacity-100" />
);
