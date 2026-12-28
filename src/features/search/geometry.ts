import { textWidth } from "../../kit/textWidth";
import { lineRuns } from "../../lib/fileFind";
import type { LineMatch, SearchHit } from "../../lib/protocol";
import { excerptOf, type Run } from "../../lib/runs";
import { isBare, type SearchRow } from "../../lib/searchRows";
import { dayName, timeOfDay } from "../../lib/time";

/** The list in numbers, so where each row is is known without drawing it. ResultRow.tsx draws them. */
const HEAD = 28;
const NAMED = 44;
const MORE = 36;
/** A line of text, and the room over and under what was said. A line of a file has less: they are read as one text. */
const LINE = 20;
const SAID_ROOM = 14;
const CODE_ROOM = 4;
/** The lowest a row is. */
export const LEAST = LINE + CODE_ROOM;

/** Inside a card's edge, between two cards, over a title and under it. */
export const EDGE = 4;
const GAP = 10;
const OVER_HEAD = 22;
const UNDER_HEAD = 4;
/** A card's own edge is drawn outside of it. */
const TOP = 2;

/** Where the words start in a row: 8, what leads it, and 10. */
export const LEAD = 28;
const START = 8 + LEAD + 10;
const END = 10;
/** Between what was said and when. */
const BESIDE = 16;
/** Where a line holds few words it takes one more. */
const NARROW = 480;

const FACE = "Hanken Grotesk Variable";
const TEXT = `400 13.5px "${FACE}"`;
const SMALL = `400 12.5px "${FACE}"`;
/** As Tailwind’s `font-mono`. */
const CODE = `400 12.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`;

const YOU = "You: ";
export type Told = { you: string; runs: Run[] };
const told = new WeakMap<SearchHit, Told>();
/** What a message says around what was looked for, and that the person said it, as in the sidebar. */
export function toldBy(hit: SearchHit): Told {
  let one = told.get(hit);
  if (!one) told.set(hit, (one = { you: hit.role === "user" ? YOU : "", runs: excerptOf(hit.snippet, 60) }));
  return one;
}

/** When it was: over it is the day of the last one, so one of that day says only the hour. */
export const whenOf = (at: number, last: number) => (dayName(at) === dayName(last) ? timeOfDay(at) : dayName(at));

const lengthOf = (runs: readonly Run[]) => runs.map(({ text }) => text).join("");
const linesFor = (width: number, room: number, most: number) => Math.max(1, Math.min(most, Math.ceil(width / Math.max(1, room))));

/** How many lines a text takes. Words break before the end of a line, so one that nearly fills them is given another. */
function linesOf(row: Extract<SearchRow, { is: "said" | "line" }>, wide: number): number {
  const most = wide < NARROW ? 3 : 2;
  const room = wide - 2 * EDGE - START - END;
  if (row.is === "line") return linesFor(textWidth(codeOf(row.line), CODE), room, 2);
  const { you, runs } = toldBy(row.hit);
  const beside = BESIDE + textWidth(whenOf(row.hit.at, row.last), SMALL);
  const width = textWidth(you + lengthOf(runs), TEXT);
  const lines = linesFor(width, room - beside, most);
  return lines > 1 && lines < most && width > lines * (room - beside) - 40 * (lines - 1) ? lines + 1 : lines;
}
const codeOf = (line: LineMatch) => lengthOf(lineRuns(line));

export type Card = { key: string; top: number; height: number };
export type Placed = { tops: number[]; heights: number[]; lines: number[]; cards: Card[] };

/** Where every row is in a list that wide, and the cards under them: one for each chat or file with what was found in it, and one for the files in a row that only have the name. */
export function place(rows: readonly SearchRow[], wide: number): Placed {
  const placed: Placed = { tops: [], heights: [], lines: [], cards: [] };
  let down = TOP;
  let card: Card | null = null;
  const close = (last: SearchRow | undefined) => {
    if (!card) return;
    down += last?.is === "line" ? 2 * EDGE : EDGE;
    card.height = down - card.top;
    card = null;
  };
  rows.forEach((row, at) => {
    const before = rows[at - 1];
    const starts = row.is === "chat" || (row.is === "file" && !(isBare(row) && before && isBare(before)));
    if (starts || row.is === "head" || row.is === "all") close(before);
    if (row.is === "head" && before) down += OVER_HEAD;
    if (row.is === "all") down += EDGE;
    if (starts) {
      down += !before ? 0 : before.is === "head" ? UNDER_HEAD : GAP;
      placed.cards.push((card = { key: row.key, top: down, height: 0 }));
      down += EDGE;
    }
    const lines = row.is === "said" || row.is === "line" ? linesOf(row, wide) : 1;
    const height = row.is === "said" ? lines * LINE + SAID_ROOM : row.is === "line" ? lines * LINE + CODE_ROOM : row.is === "head" ? HEAD : row.is === "chat" || row.is === "file" ? NAMED : MORE;
    placed.tops.push(down);
    placed.heights.push(height);
    placed.lines.push(lines);
    down += height;
  });
  close(rows.at(-1));
  placed.tops.push(down);
  return placed;
}
