import { Text, type ChangeSpec } from "@codemirror/state";
import { isFormula, moveRefs, type Move } from "./formulaRefs";
import { extOf } from "./library";

/** What parts the cells of a row. */
export type Separator = "," | ";" | "\t" | "|";
/** A cell in its row's text: `from` and `to` hold its quotes, `value` does not. */
export type Cell = { from: number; to: number; value: string; quoted: boolean };
export type CellEdit = { row: number; column: number; value: string };
/** Rows or columns, from the first of them to the one after the last. */
export type Span = { from: number; to: number };

const SEPARATORS: readonly Separator[] = [",", ";", "\t", "|"];
/** How many rows say what parts them. */
const SNIFFED = 20;
/** Rows whose cells are had at once: more than a screen has, and more than one that is copied. */
const HELD = 4000;

/** The cells of one row. A quote opens a cell only at its start, and one that never ends is a letter. */
export function cellsOf(text: string, by: string): Cell[] {
  // The end of a line of another system, in a file with several kinds.
  const end = text.endsWith("\r") ? text.length - 1 : text.length;
  const cells: Cell[] = [];
  let from = 0;
  while (true) {
    const close = text[from] === '"' ? closing(text, from, end) : -1;
    const next = text.indexOf(by, close < 0 ? from : close + 1);
    const to = next < 0 || next >= end ? end : next;
    const value = close < 0 ? text.slice(from, to) : text.slice(from + 1, close).replaceAll('""', '"') + text.slice(close + 1, to);
    cells.push({ from, to, value, quoted: close >= 0 });
    if (to === end) return cells;
    from = to + 1;
  }
}

function closing(text: string, from: number, end: number): number {
  for (let at = text.indexOf('"', from + 1); at >= 0 && at < end; at = text.indexOf('"', at + 2)) if (text[at + 1] !== '"') return at;
  return -1;
}

/** What parts the cells of a file: what does it alike in most of its first rows. */
export function separatorOf(name: string, doc: Text): Separator {
  if (extOf(name) === "tsv") return "\t";
  const first = doc.line(1).text;
  const said = /^sep=(.)\r?$/i.exec(first)?.[1] as Separator | undefined;
  if (said && SEPARATORS.includes(said)) return said;
  let best: { by: Separator; score: number } = { by: ",", score: 0 };
  for (const by of SEPARATORS) {
    const sheet = new SheetText(doc, by, SNIFFED);
    const counts = Array.from({ length: sheet.rows }, (_, row) => sheet.cells(row).length).filter((count, row) => count > 1 || sheet.cells(row)[0]!.value !== "");
    const alike = counts.filter((count) => count === counts[0]).length;
    const score = counts[0]! > 1 ? alike / counts.length + Math.min(counts[0]!, 50) / 1000 : 0;
    if (score > best.score) best = { by, score };
  }
  return best.by;
}

const splice = (from: number, to: number, insert: string): ChangeSpec => ({ from, to, insert: Text.of(insert.split("\n")) });

/**
 * The rows and cells of a file's text, which stays the only thing there is: what is asked of the sheet is answered as changes of that text, of nothing but
 * the letters that are others. So what nobody touched keeps its quotes, its zeros and its line ends.
 */
export class SheetText {
  readonly rows: number;
  /** As many columns as its widest row. */
  readonly width: number;
  /** The rows that may have a formula, in order. */
  readonly formulaRows: readonly number[];
  /** The first line of each row, when some of them have several. */
  private readonly starts: readonly number[] | null;
  private readonly held = new Map<number, Cell[]>();

  constructor(
    readonly doc: Text,
    readonly by: Separator,
    most = Infinity,
  ) {
    const starts: number[] = [];
    const formulas: number[] = [];
    const formula = new RegExp(`(?:^|\\${by})"?=`);
    let [line, width, several] = [0, 0, false];
    // Once a quote has nothing that ends it, no other one goes past its own line.
    let endless = false;
    const lines = doc.iterLines();
    for (let next = lines.next(); !next.done && starts.length < most; next = lines.next()) {
      line += 1;
      const start = line;
      let text = next.value;
      starts.push(start);
      if (!endless && text.includes('"') && isOpen(text, by)) {
        const parts = [text];
        const ahead = doc.iterLines(line + 1);
        let found = false;
        for (let more = line < doc.lines ? ahead.next() : { done: true as const, value: "" }; !more.done; more = ahead.next()) {
          parts.push(more.value);
          // Only a line with a quote can end it.
          if (more.value.includes('"') && !isOpen(more.value, by, true)) {
            found = true;
            break;
          }
        }
        if (found) {
          text = parts.join("\n");
          several = true;
          for (let skipped = 1; skipped < parts.length; skipped += 1) lines.next();
          line += parts.length - 1;
        } else endless = true;
      }
      if (formula.test(text)) formulas.push(starts.length - 1);
      width = Math.max(width, text.includes('"') ? cellsOf(text, by).length : count(text, by) + 1);
    }
    // What comes after the last line end is not a row until something is in it.
    if (starts.length > 0 && starts.at(-1) === doc.lines && doc.line(doc.lines).length === 0) starts.pop();
    this.rows = starts.length;
    this.width = this.rows === 0 ? 0 : width;
    this.starts = several ? starts : null;
    this.formulaRows = formulas;
  }

  private lineOf(row: number): number {
    return this.starts ? this.starts[row]! : row + 1;
  }

  private startOf(row: number): number {
    return this.doc.line(this.lineOf(row)).from;
  }

  private endOf(row: number): number {
    if (!this.starts) return this.doc.line(row + 1).to;
    return row + 1 < this.rows ? this.doc.line(this.starts[row + 1]! - 1).to : this.doc.line(this.endsInBreak ? this.doc.lines - 1 : this.doc.lines).to;
  }

  private get endsInBreak(): boolean {
    return this.doc.lines > 1 && this.doc.line(this.doc.lines).length === 0;
  }

  /** How its lines end, as its last whole one does. */
  private get lineEnd(): string {
    return this.rows > 0 && this.doc.lines > 1 && this.doc.line(Math.max(1, Math.min(this.rows, this.doc.lines - 1))).text.endsWith("\r") ? "\r\n" : "\n";
  }

  cells(row: number): Cell[] {
    if (row >= this.rows) return [];
    const held = this.held.get(row);
    if (held) return held;
    const cells = cellsOf(this.starts ? this.doc.sliceString(this.startOf(row), this.endOf(row), "\n") : this.doc.line(row + 1).text, this.by);
    if (this.held.size >= HELD) this.held.clear();
    this.held.set(row, cells);
    return cells;
  }

  /** Whether what is looked for, in small letters, may be in a row: quicker than its cells. */
  may(row: number, query: string): boolean {
    return this.starts !== null || query.includes('"') || this.doc.line(row + 1).text.toLowerCase().includes(query);
  }

  value(row: number, column: number): string {
    return this.cells(row)[column]?.value ?? "";
  }

  /** The row that has a line of the text. */
  rowAt(line: number): number {
    if (!this.starts) return Math.max(0, Math.min(line, this.rows) - 1);
    let [low, high] = [0, this.rows - 1];
    while (low < high) {
      const half = (low + high + 1) >> 1;
      if (this.starts[half]! <= line) low = half;
      else high = half - 1;
    }
    return Math.max(0, low);
  }

  /** The cell that has a place of the text. */
  placeOf(at: number): { row: number; column: number } {
    const row = this.rowAt(this.doc.lineAt(Math.min(at, this.doc.length)).number);
    if (row >= this.rows) return { row, column: 0 };
    const within = at - this.startOf(row);
    const column = this.cells(row).findIndex(({ to }) => within <= to);
    return { row, column: Math.max(0, column) };
  }

  /** Quotes only where they are needed, and where they were. */
  private written(value: string, quoted = false): string {
    return quoted || value.includes(this.by) || /["\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }

  /** Writes in cells, there or past what there is. */
  set(edits: readonly CellEdit[]): ChangeSpec[] {
    const byRow = new Map<number, Map<number, string>>();
    for (const { row, column, value } of edits) (byRow.get(row) ?? byRow.set(row, new Map()).get(row)!).set(column, value);
    const changes: ChangeSpec[] = [];
    const added = new Map<number, Map<number, string>>();
    for (const [row, values] of byRow) {
      // Nothing written past the end is nothing.
      if (row >= this.rows) {
        for (const [column, value] of values) if (value === "") values.delete(column);
        if (values.size > 0) added.set(row, values);
        continue;
      }
      const cells = this.cells(row);
      const start = this.startOf(row);
      for (const [column, value] of values) {
        const cell = cells[column];
        if (cell && cell.value !== value) changes.push(splice(start + cell.from, start + cell.to, this.written(value, cell.quoted)));
      }
      const past = [...values].filter(([column, value]) => column >= cells.length && value !== "");
      if (past.length > 0) changes.push(splice(start + cells.at(-1)!.to, start + cells.at(-1)!.to, this.by + this.line(new Map(past), cells.length)));
    }
    if (added.size > 0) changes.push(this.append(added));
    return changes;
  }

  private line(values: ReadonlyMap<number, string>, from = 0, width = 0): string {
    const to = Math.max(width - 1, ...values.keys());
    return Array.from({ length: to - from + 1 }, (_, at) => this.written(values.get(from + at) ?? "")).join(this.by);
  }

  private append(rows: ReadonlyMap<number, ReadonlyMap<number, string>>): ChangeSpec {
    const last = Math.max(...rows.keys());
    const lines = Array.from({ length: last - this.rows + 1 }, (_, at) => this.line(rows.get(this.rows + at) ?? new Map(), 0, this.width));
    const end = this.lineEnd;
    const { length } = this.doc;
    return splice(length, length, length === 0 || this.endsInBreak ? lines.map((line) => line + end).join("") : end + lines.join(end));
  }

  private moved(move: Move, stays: (row: number, column: number) => boolean): ChangeSpec[] {
    return this.formulaRows.flatMap((row) =>
      this.cells(row).flatMap(({ value, quoted, from, to }, column) => {
        if (!isFormula(value) || !stays(row, column)) return [];
        const next = moveRefs(value, move);
        const start = this.startOf(row);
        return next === value ? [] : [splice(start + from, start + to, this.written(next, quoted))];
      }),
    );
  }

  /** Empty rows before that one, as wide as it. What the formulas say goes with what it was about. */
  insertRows(at: number, many: number): ChangeSpec[] {
    if (at >= this.rows) return [];
    const line = this.by.repeat(this.cells(at).length - 1) + this.lineEnd;
    const start = this.startOf(at);
    return [...this.moved({ along: "row", at, by: many }, () => true), splice(start, start, line.repeat(many))];
  }

  deleteRows({ from, to: said }: Span): ChangeSpec[] {
    const to = Math.min(said, this.rows);
    if (from >= to) return [];
    let [start, end] = [this.startOf(from), to < this.rows ? this.startOf(to) : this.doc.length];
    if (to === this.rows && from > 0 && !this.endsInBreak) {
      start = this.endOf(from - 1);
      if (this.lineEnd === "\r\n") start -= 1;
    }
    end = Math.max(start, end);
    return [...this.moved({ along: "row", at: from, by: from - to }, (row) => row < from || row >= to), splice(start, end, "")];
  }

  /** Empty columns before that one, in the rows that get there. */
  insertColumns(at: number, many: number): ChangeSpec[] {
    if (at >= this.width) return [];
    const changes = this.moved({ along: "column", at, by: many }, () => true);
    const more = this.by.repeat(many);
    for (let row = 0; row < this.rows; row += 1) {
      const cell = this.cells(row)[at];
      const start = cell && this.startOf(row) + cell.from;
      if (start !== undefined) changes.push(splice(start, start, more));
    }
    return changes;
  }

  deleteColumns({ from, to }: Span): ChangeSpec[] {
    const changes = this.moved({ along: "column", at: from, by: from - to }, (_, column) => column < from || column >= to);
    for (let row = 0; row < this.rows; row += 1) {
      const cells = this.cells(row);
      if (cells.length <= from) continue;
      const start = this.startOf(row);
      const first = from > 0 ? cells[from]!.from - 1 : 0;
      const last = cells.length <= to ? cells.at(-1)!.to : from > 0 ? cells[to]!.from - 1 : cells[to]!.from;
      if (last > first) changes.push(splice(start + first, start + last, ""));
    }
    return changes;
  }
}

/** Whether a line ends inside quotes. `inside`: it starts there. */
function isOpen(text: string, by: string, inside = false): boolean {
  let at = 0;
  let open = inside;
  while (true) {
    if (open || text[at] === '"') {
      let close = text.indexOf('"', open ? at : at + 1);
      while (close >= 0 && text[close + 1] === '"') close = text.indexOf('"', close + 2);
      if (close < 0) return true;
      open = false;
      at = close + 1;
    }
    const next = text.indexOf(by, at);
    if (next < 0) return false;
    at = next + 1;
  }
}

function count(text: string, by: string): number {
  let many = 0;
  for (let at = text.indexOf(by); at >= 0; at = text.indexOf(by, at + 1)) many += 1;
  return many;
}

/** What is pasted, as Excel, Sheets and a page put it: rows of cells parted by tabs. */
export function pastedCells(text: string): string[][] {
  const doc = Text.of(text.replace(/\r\n?/g, "\n").split("\n"));
  const sheet = new SheetText(doc, "\t");
  return Array.from({ length: sheet.rows }, (_, row) => sheet.cells(row).map(({ value }) => value));
}

export function copiedCells(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map((value) => (/["\t\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)).join("\t")).join("\n");
}

const NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)?%?$/i;

/** What a cell counts as in a formula: a number, yes or no, or its text. A code keeps its zeros and every digit, so it is no number. */
export function countsAs(value: string): string | number | boolean | null {
  const text = value.trim();
  if (text === "") return value === "" ? null : value;
  if (/^(?:true|false)$/i.test(text)) return text.toLowerCase() === "true";
  if (!/\d/.test(text) || !NUMBER.test(text) || /^[-+]?0\d/.test(text) || text.replace(/\D/g, "").length > 15) return value;
  const number = Number(text.replace(/[,%]/g, ""));
  return text.endsWith("%") ? number / 100 : number;
}
