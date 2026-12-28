/** The rows of a chat that are drawn, by the ids of the first and the last. No first, in a chat that had none: from the start. No last: to the end, whatever comes. With `later` rows that are not here yet, there is always a last. */
export type Range = { from: string | null; to: string | null };

/** How many rows a chat opens with at its end: about a screen, and what it lacks comes before it is painted (Talk.tsx). */
export const LAST = 15;
/** And how many under the row it was being read at, which can only be put in its place with a screen under it. */
export const OPENS = 40;
/** How many more each time the reader comes near an end of what is drawn: a few, which fit in a frame. */
export const STEP = 12;
/** The most rows drawn at once: past it, the ones farthest from the reader go as others come. Many times what fits on a screen. */
export const MOST = 240;

const lastOf = (rows: readonly string[], at: number, later: boolean): string | null => rows[at] ?? (later ? (rows.at(-1) ?? null) : null);

/** The last rows; or, going to where it is read, the ones around that row. */
export function opening(rows: readonly string[], at: string | null, later = false): Range {
  const row = at === null ? -1 : rows.indexOf(at);
  if (row < 0) return { from: rows[Math.max(0, rows.length - LAST)] ?? null, to: null };
  return { from: rows[Math.max(0, row - STEP)]!, to: lastOf(rows, row + OPENS, later) };
}

/** The rows of a range. Null when its first is no longer one of them. */
export function within(rows: readonly string[], { from, to }: Range): readonly string[] | null {
  const first = from === null ? 0 : rows.indexOf(from);
  if (first < 0) return null;
  const last = to === null ? -1 : rows.indexOf(to);
  return rows.slice(first, last < 0 ? undefined : last + 1);
}

/** With more rows at one end, from those there are, and never too many. The same range when there are none. */
export function further(rows: readonly string[], range: Range, side: "top" | "end", later = false): Range {
  const from = range.from === null ? 0 : rows.indexOf(range.from);
  const to = range.to === null ? rows.length - 1 : rows.indexOf(range.to);
  if (side === "top") {
    if (from <= 0) return range;
    const first = Math.max(0, from - STEP);
    return { from: rows[first]!, to: to - first < MOST ? range.to : rows[first + MOST - 1]! };
  }
  if (range.to === null) return range;
  const last = to + STEP;
  const first = Math.max(from, last - MOST + 1);
  const next = { from: first === from ? range.from : rows[first]!, to: lastOf(rows, last, later) };
  return next.to === range.to ? range : next;
}
