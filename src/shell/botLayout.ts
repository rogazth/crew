import type { Place } from "../state/pinned";

/** The bots' numbers. A row of the list and a cell of the grid are always this high (BotRow.tsx); a cell is at least `LEAST` wide. */
export const ROW = 48;
export const CELL = 84;
export const LEAST = 80;
export const GAP = 4;
/** What the grid leaves between it and the list. */
export const UNDER = 6;

/** The grid's columns, as `auto-fill` counts them. */
export const columnsIn = (width: number) => Math.max(1, Math.floor((width + GAP) / (LEAST + GAP)));

export type Grid = { columns: number; width: number };
export const gridIn = (width: number): Grid => {
  const columns = columnsIn(width);
  return { columns, width: (width + GAP) / columns - GAP };
};

export function gridHeight(count: number, { columns }: Grid): number {
  const rows = Math.ceil(count / columns);
  return rows && rows * (CELL + GAP) - GAP + UNDER;
}

export const cellAt = (at: number, { columns, width }: Grid) => ({ x: (at % columns) * (width + GAP), y: Math.floor(at / columns) * (CELL + GAP) });

const within = (value: number, most: number) => Math.max(0, Math.min(most, value));

/** The place among `count` cells that a point is over. */
export function cellUnder(x: number, y: number, count: number, { columns, width }: Grid): number {
  const column = within(Math.floor(x / (width + GAP)), columns - 1);
  return within(Math.max(0, Math.floor(y / (CELL + GAP))) * columns + column, count);
}

/** The place among `count` rows that one held with its top at `y` is nearest to. */
export const rowUnder = (y: number, count: number) => within(Math.round(y / ROW), count);

/** One step from where a bot is, through the featured ones and on through the list. Null at either end. */
export function stepped(pins: readonly string[], rows: readonly string[], id: string, by: 1 | -1): Place | null {
  const pinned = pins.includes(id);
  const mine = pinned ? pins : rows;
  const at = mine.indexOf(id) + by;
  if (pinned && at >= mine.length) return { pinned: false, after: null };
  if (!pinned && at < 0) return { pinned: true };
  if (at < 0 || at >= mine.length) return null;
  return { pinned, after: mine.filter((other) => other !== id)[at - 1] ?? null };
}
