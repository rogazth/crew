import { CompactSelection, type GridSelection, type Rectangle } from "@glideapps/glide-data-grid";
import { isFormula, shiftRefs } from "../../lib/formulaRefs";
import type { SheetSource } from "../../lib/sheetSource";
import { copiedCells, pastedCells, type CellEdit } from "../../lib/sheetText";

/** What was copied here last, as it was typed: what comes back pasted with the same words keeps its formulas. */
let copied: { words: string; rows: string[][]; row: number; column: number } | null = null;

export const pickOf = (column: number, row: number, width = 1, height = 1): GridSelection => ({
  current: { cell: [column, row], range: { x: column, y: row, width, height }, rangeStack: [] },
  rows: CompactSelection.empty(),
  columns: CompactSelection.empty(),
});

/** The cells that are picked, as one block of those there are. */
export function blockOf({ current, rows, columns }: GridSelection, source: { rows: number; width: number }): Rectangle | null {
  if (rows.length > 0) return { x: 0, y: rows.first()!, width: source.width, height: rows.last()! - rows.first()! + 1 };
  if (columns.length > 0) return { x: columns.first()!, y: 0, width: columns.last()! - columns.first()! + 1, height: source.rows };
  return current?.range ?? null;
}

const grid = <T>({ x, y, width, height }: Rectangle, of: (row: number, column: number) => T): T[][] => Array.from({ length: height }, (_, row) => Array.from({ length: width }, (_, column) => of(y + row, x + column)));

/** Puts what the cells come to on the clipboard, as Excel and Sheets take it. */
export function copyCells(event: ClipboardEvent, selection: GridSelection, source: SheetSource) {
  const block = blockOf(selection, source);
  if (!block) return;
  // Nothing goes on past what there is, except a cell that is picked by itself.
  const held = { ...block, width: Math.max(1, Math.min(block.width, source.width - block.x)), height: Math.max(1, Math.min(block.height, source.rows - block.y)) };
  const taken = () => copiedCells(grid(held, source.shown));
  const written = grid(held, source.written);
  const keep = (words: string) => (copied = { words, rows: written, row: held.y, column: held.x });
  const words = taken();
  event.preventDefault();
  event.clipboardData!.setData("text/plain", words);
  keep(words);
  // A formula that nobody had looked at is still being worked out.
  if (written.some((row) => row.some(isFormula)))
    void source.settled?.().then(() => {
      const now = taken();
      if (now === words) return;
      keep(now);
      void navigator.clipboard.writeText(now);
    });
}

/** What pasting there writes, and the block it fills. One cell, or a block that fits in it a few times, fills all that is picked. */
export function pasteCells(words: string, selection: GridSelection, source: SheetSource): { edits: CellEdit[]; block: Rectangle } | null {
  const picked = blockOf(selection, { rows: Math.max(1, source.rows), width: Math.max(1, source.width) });
  if (!picked) return null;
  const own = copied && copied.words === words.replace(/\r\n?/g, "\n") ? copied : null;
  const rows = own?.rows ?? pastedCells(words);
  const width = Math.max(0, ...rows.map((row) => row.length));
  if (width === 0) return null;
  const times = picked.width % width === 0 && picked.height % rows.length === 0;
  const block = { x: picked.x, y: picked.y, width: times ? picked.width : width, height: times ? picked.height : rows.length };
  return { edits: tile(rows, block, own), block };
}

/** A block written over and over in another, with what its formulas name going along. */
function tile(rows: readonly (readonly string[])[], block: Rectangle, from: { row: number; column: number } | null): CellEdit[] {
  const width = Math.max(...rows.map((row) => row.length));
  return grid(block, (row, column) => {
    const [y, x] = [(row - block.y) % rows.length, (column - block.x) % width];
    const value = rows[y]![x] ?? "";
    return { row, column, value: from && isFormula(value) ? shiftRefs(value, row - from.row - y, column - from.column - x) : value };
  }).flat();
}

/** What dragging the corner of a block writes: a formula goes along, numbers that go one after another go on. */
export function fillCells(from: Rectangle, to: Rectangle, source: SheetSource): CellEdit[] {
  const rows = grid(from, source.written);
  const down = to.height > from.height;
  const inside = ({ row, column }: CellEdit) => row >= from.y && row < from.y + from.height && column >= from.x && column < from.x + from.width;
  return grid(to, (row, column) => ({ row, column, value: "" }))
    .flat()
    .filter((edit) => !inside(edit))
    .map(({ row, column }) => {
      const mod = (at: number, by: number) => ((at % by) + by) % by;
      const [y, x] = [from.y + mod(row - from.y, from.height), from.x + mod(column - from.x, from.width)];
      const value = source.written(y, x);
      if (isFormula(value)) return { row, column, value: shiftRefs(value, row - y, column - x) };
      const line = down ? rows.map((one) => one[x - from.x]!) : rows[y - from.y]!;
      return { row, column, value: goesOn(line, down ? row - from.y : column - from.x) ?? value };
    });
}

/** The one that comes at a place after numbers with the same step: 1, 2 goes on to 3. */
function goesOn(line: readonly string[], at: number): string | null {
  if (line.length < 2 || !line.every((value) => /^-?(?:0|[1-9]\d{0,14})$/.test(value))) return null;
  const numbers = line.map(Number);
  const step = numbers[1]! - numbers[0]!;
  return numbers.every((number, index) => number === numbers[0]! + step * index) ? String(numbers[0]! + step * at) : null;
}

/** All that is picked, with nothing in it. */
export function clearedCells(selection: GridSelection, source: SheetSource): CellEdit[] {
  const { current, rows, columns } = selection;
  const blocks = rows.length > 0 ? rows.toArray().map((y) => ({ x: 0, y, width: source.width, height: 1 })) : columns.length > 0 ? columns.toArray().map((x) => ({ x, y: 0, width: 1, height: source.rows })) : current ? [current.range, ...current.rangeStack] : [];
  return blocks.flatMap((block) => grid({ ...block, height: Math.max(0, Math.min(block.height, source.rows - block.y)) }, (row, column) => ({ row, column, value: "" })).flat());
}
