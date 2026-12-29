import type { Place } from "../state/pinned";

/** The bots' sizes: how high a row of the list and a cell of the grid always are, the face in each, and what a row leaves at its sides. */
export type Sizes = { row: number; cell: number; face: number; big: number; pad: number };
export const DESK: Sizes = { row: 48, cell: 84, face: 30, big: 44, pad: 6 };
/** On a phone, seen at arm's length and pressed with a thumb. */
export const HAND: Sizes = { row: 60, cell: 96, face: 44, big: 56, pad: 8 };

/** The sizes for the styles: BotRow.tsx and bots.css take them from here. */
export const inStyle = ({ row, cell, face, big, pad }: Sizes) => ({
  "--bot-row": `${row}px`,
  "--bot-cell": `${cell}px`,
  "--bot-face": `${face}px`,
  "--bot-big": `${big}px`,
  "--bot-pad": `${pad}px`,
  "--bot-small": String(face / big),
});

/** A cell is at least this wide. */
export const LEAST = 80;
export const GAP = 4;
/** What the grid leaves between it and the list. */
export const UNDER = 6;

/** The grid's columns, as `auto-fill` counts them. */
export const columnsIn = (width: number) => Math.max(1, Math.floor((width + GAP) / (LEAST + GAP)));

export type Grid = { columns: number; width: number; height: number };
export const gridIn = (width: number, { cell }: Sizes): Grid => {
  const columns = columnsIn(width);
  return { columns, width: (width + GAP) / columns - GAP, height: cell };
};

export function gridHeight(count: number, { columns, height }: Grid): number {
  const rows = Math.ceil(count / columns);
  return rows && rows * (height + GAP) - GAP + UNDER;
}

export const cellAt = (at: number, { columns, width, height }: Grid) => ({ x: (at % columns) * (width + GAP), y: Math.floor(at / columns) * (height + GAP) });

const within = (value: number, most: number) => Math.max(0, Math.min(most, value));

/** The place among `count` cells that a point is over. */
export function cellUnder(x: number, y: number, count: number, { columns, width, height }: Grid): number {
  const column = within(Math.floor(x / (width + GAP)), columns - 1);
  return within(Math.max(0, Math.floor(y / (height + GAP))) * columns + column, count);
}

/** The place among `count` rows that one held with its top at `y` is nearest to. */
export const rowUnder = (y: number, count: number, { row }: Sizes) => within(Math.round(y / row), count);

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
