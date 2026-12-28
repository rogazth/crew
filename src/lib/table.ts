import { plain } from "./entities";
import { uncommented, type Token, type Tokens } from "./markdown";

/** What a cell says, with none of how it was written. */
export function cellWords(tokens: readonly Token[] = []): string {
  return tokens.map(wordsOf).join("").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

function wordsOf(token: Token): string {
  switch (token.type) {
    case "br":
      return "\n";
    case "codespan":
    case "escape":
    case "formula":
      return token.text as string;
    case "image":
      return plain(token.text as string);
    case "html":
      return /^<br\s*\/?>$/i.test(token.raw.trim()) ? "\n" : uncommented(token.raw);
    default: {
      const { tokens, text = "" } = token as Tokens.Generic & { text?: string };
      return tokens ? tokens.map(wordsOf).join("") : plain(text);
    }
  }
}

const MONEY = "[$€£¥]";
const NUMBER = new RegExp(`^([+\\-−]?)\\s*(${MONEY}?)\\s*([+\\-−]?)(\\d[\\d.,'’ \\u00a0\\u202f]*|\\.\\d+)(.*)$`, "s");
/** The comma is for the decimals: "12,5", "1.234,56", "1.234.567". */
const COMMA = /^\d+,(?:\d{1,2}|\d{4,})$|\.\d{3},\d+$|\.\d{3}\.\d{3}$/;

type Amount = { below: boolean; digits: string; unit: string };

/** A number and what it is of. Null for what only has some in it, as a date or a version. */
function amountOf(text: string): Amount | null {
  const [, sign, money, late, digits, rest] = NUMBER.exec(text.trim()) ?? [];
  if (digits === undefined || (sign && late)) return null;
  const unit = rest!.trim();
  if (/\d/.test(unit) || unit.length > 12 || /^[^\p{L}%°\p{Sc}]/u.test(unit)) return null;
  return { below: /[-−]/.test(sign! + late!), digits: digits.replace(/['’\s]/g, "").replace(/[.,]$/, ""), unit: `${money}${unit}`.toLowerCase() };
}

function valueOf({ below, digits, unit: _ }: Amount, comma: boolean): number {
  // One group of three after a comma is a thousand: agents write in English unless the column says otherwise.
  const value = Number(comma ? digits.replaceAll(".", "").replace(",", ".") : digits.replaceAll(",", ""));
  return below ? -value : value;
}

/** What each cell of a column is worth: all of them numbers of the same, or null when it is a column of words. A cell with no number in it has none. */
function amounts(cells: readonly string[]): (number | null)[] | null {
  const read = cells.map((cell) => (/\d/.test(cell) ? amountOf(cell) : null));
  if (read.every((one) => one === null) || read.some((one, at) => !one && /\d/.test(cells[at]!))) return null;
  // Nothing of something, as in "0", needs no unit.
  const units = new Set(read.flatMap((one) => (one && !(one.unit === "" && Number(one.digits) === 0) ? [one.unit] : [])));
  if (units.size > 1) return null;
  const comma = read.some((one) => one && COMMA.test(one.digits));
  const values = read.map((one) => one && valueOf(one, comma));
  return values.some(Number.isNaN) ? null : values;
}

export type Sort = { column: number; down: boolean };

/** The next one of pressing a column: up, down, and as it was written. */
export function nextSort(sort: Sort | null, column: number): Sort | null {
  if (sort?.column !== column) return { column, down: false };
  return sort.down ? null : { column, down: true };
}

const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The rows by a column, each as its place in the table. What has nothing to compare goes last, either way. */
export function sorted(rows: readonly (readonly string[])[], sort: Sort | null): number[] {
  const order = rows.map((_, at) => at);
  if (!sort) return order;
  const cells = rows.map((row) => row[sort.column] ?? "");
  const values = amounts(cells);
  const empty = (at: number) => (values ? values[at] === null : !/[\p{L}\p{N}]/u.test(cells[at]!));
  const compare = (a: number, b: number) => (values ? values[a]! - values[b]! : words.compare(cells[a]!, cells[b]!));
  return order.sort((a, b) => Number(empty(a)) - Number(empty(b)) || (empty(a) ? 0 : compare(a, b) * (sort.down ? -1 : 1)) || a - b);
}

const PLAIN_NUMBER = /^[+-]?[$€£¥]?(?:\d[\d.,]*|\.\d+)(?:e[+-]?\d+)?\s?[%$€£¥]?$/i;
/** Spreadsheets run a cell that starts so, some of them also with the wide letters of a Japanese keyboard. */
const RUNS = /^\s*[=+\-@＝＋－＠]/;

const quoted = (cell: string, between: string) => (cell.includes(between) || /["\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
const lines = (rows: readonly (readonly string[])[], between: string, end: string) => rows.map((row) => row.map((cell) => quoted(cell, between)).join(between)).join(end);

/** What a spreadsheet takes when it is pasted. */
export const asTabs = (rows: readonly (readonly string[])[]): string => lines(rows, "\t", "\n");

/** A file for a spreadsheet. The mark at its start is how Excel knows the letters it is in, and a cell it would run is words. */
export const asCsv = (rows: readonly (readonly string[])[]): string => `\ufeff${lines(rows.map((row) => row.map((cell) => (RUNS.test(cell) && !PLAIN_NUMBER.test(cell) ? `'${cell}` : cell))), ",", "\r\n")}\r\n`;
