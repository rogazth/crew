import { formatValue, read, type Cell } from "hucre";
import { NotRead } from "./fileProblem";
import type { SheetSource } from "./sheetSource";

/** A sheet of an Excel or OpenDocument file, with only the cells that have something. */
export type BookSheet = {
  name: string;
  rows: number;
  width: number;
  shown: Map<number, string>;
  /** What was typed in it, where that is not what it shows. */
  written: Map<number, string>;
  counts: Set<number>;
  strong: Set<number>;
  widths: Record<number, number>;
};

/** No sheet has more columns. */
const WIDEST = 16_384;
const keyOf = (row: number, column: number) => row * WIDEST + column;
const MOST_BYTES = 512 * 1024 * 1024;

/** As a sheet shows a number nobody gave a format: no more digits than are right. */
const plain = (value: number) => String(Number(value.toPrecision(15)));
/** The day, and the time when it has one. */
const dated = (value: Date) => value.toISOString().replace(/T00:00:00\.000Z$/, "").replace(/\.000Z$/, "").replace("T", " ");

function shownOf({ value, style }: Cell, is1904: boolean): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return dated(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const format = style?.numFmt;
  if (typeof value !== "number") return String(value);
  return !format || format === "General" ? plain(value) : formatValue(value, format, { is1904 });
}

export async function readBook(bytes: Uint8Array): Promise<BookSheet[]> {
  const book = await read(bytes, { readStyles: true, dates: "serial", sparse: true, maxDecompressedBytes: MOST_BYTES }).catch((failure: unknown) => {
    if (/over the \d+ limit/.test(String(failure))) throw new Error("Too large to show", { cause: failure });
    throw new NotRead("damaged", failure);
  });
  const is1904 = book.dateSystem === "1904";
  return book.sheets
    .filter(({ hidden, veryHidden }) => !hidden && !veryHidden)
    .map(({ name, rows, cells: held, columns = [] }) => {
      const sheet: BookSheet = { name, rows: 0, width: 0, shown: new Map(), written: new Map(), counts: new Set(), strong: new Set(), widths: {} };
      // An OpenDocument one has its values in rows, and only what else is known of them in cells.
      const cells = new Map<string, Cell>();
      rows.forEach((row, y) => row.forEach((value, x) => value !== null && cells.set(`${y},${x}`, { value, type: "string" })));
      held?.forEach((cell, at) => cells.set(at, cell));
      for (const [at, cell] of cells) {
        const [row, column] = at.split(",").map(Number) as [number, number];
        const shown = shownOf(cell, is1904);
        const typed = cell.formula ? `=${cell.formula}` : typeof cell.value === "number" ? plain(cell.value) : shown;
        if (!shown && !typed) continue;
        const key = keyOf(row, column);
        sheet.rows = Math.max(sheet.rows, row + 1);
        sheet.width = Math.max(sheet.width, column + 1);
        sheet.shown.set(key, shown);
        // The number behind a date says nothing to whoever reads it.
        if (cell.formula || (typeof cell.value === "number" && !/[ymdhs]/i.test((cell.style?.numFmt ?? "").replace(/"[^"]*"|\[[^\]]*\]|General/gi, "")))) if (typed !== shown) sheet.written.set(key, typed);
        if (typeof cell.value === "number") sheet.counts.add(key);
        if (cell.style?.font?.bold) sheet.strong.add(key);
      }
      // In letters, as wide as its own font has them.
      columns.forEach((column, at) => column?.width && at < sheet.width && (sheet.widths[at] = Math.round(Math.min(480, Math.max(24, column.width * 7 + 12)))));
      return sheet;
    });
}

export const bookSource = ({ rows, width, shown, written, counts, strong }: BookSheet): SheetSource => ({
  rows,
  width,
  shown: (row, column) => shown.get(keyOf(row, column)) ?? "",
  written: (row, column) => written.get(keyOf(row, column)) ?? shown.get(keyOf(row, column)) ?? "",
  counts: (row, column) => counts.has(keyOf(row, column)),
  strong: (row, column) => strong.has(keyOf(row, column)),
});
