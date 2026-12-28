import type { ChangeSet } from "@codemirror/state";
import type { GridSelection, Rectangle } from "@glideapps/glide-data-grid";
import { create } from "zustand";
import { blockOf, pickOf } from "../../kit/sheet/clip";
import { Calc } from "../../lib/calc";
import { separatorOf, SheetText, type CellEdit, type Separator } from "../../lib/sheetText";
import { textSource, type SheetSource } from "../../lib/sheetSource";
import { onFileClosed } from "../../state/fileEdits";
import type { Cells, Doc } from "./doc";
import { recount } from "./finding";

type Place = readonly [row: number, column: number];
export type Sheeted = {
  source: SheetSource;
  selection: GridSelection;
  widths: Readonly<Record<number, number>>;
  found: { places: readonly Place[]; keys: ReadonlySet<string>; at: number } | null;
};

/** Past this many they are not counted, nor shown. */
const COUNTED = 9999;
const keyOf = (row: number, column: number) => `${row}:${column}`;

/** The rows, or columns, that are picked, as one stretch. */
export function stretchOf(selection: GridSelection, source: { rows: number; width: number }, along: "row" | "column"): { from: number; to: number } {
  const block = blockOf(selection, source) ?? { x: 0, y: 0, width: 1, height: 1 };
  return along === "row" ? { from: block.y, to: block.y + block.height } : { from: block.x, to: block.x + block.width };
}

/** A file's text as a sheet of cells. The text stays the only thing there is, so its history, its save and what the disk does are its doc's. */
export class Sheet implements Cells {
  private text: SheetText;
  private readonly by: Separator;
  private readonly calc: Calc;
  private readonly stop: () => void;
  private query = "";
  readonly state;
  /** Where it was left. */
  left = { row: 0, column: 0 };
  /** Set while its page shows. */
  private page: { show: (row: number, column: number) => void; focus: () => void } | null = null;

  constructor(
    private readonly doc: Doc,
    name: string,
  ) {
    this.by = separatorOf(name, doc.lines);
    this.text = new SheetText(doc.lines, this.by);
    this.calc = new Calc(this.text, () => this.state.setState({ source: textSource(this.text, this.calc) }));
    this.state = create<Sheeted>()(() => ({ source: textSource(this.text, this.calc), selection: pickOf(0, 0), widths: {}, found: null }));
    this.stop = doc.hear((changes) => this.follow(changes));
  }

  /** Its page shows, until what this returns is called. */
  onPage(page: NonNullable<Sheet["page"]>): () => void {
    this.doc.cells = this;
    this.page = page;
    recount(this.doc);
    return () => {
      if (this.doc.cells === this) this.doc.cells = null;
      this.page = null;
    };
  }

  leaveAt(row: number, column: number) {
    this.left = { row, column };
  }

  private follow(changes: ChangeSet) {
    this.text = new SheetText(this.doc.lines, this.by);
    this.calc.follow(this.text, changes);
    this.state.setState({ source: textSource(this.text, this.calc) });
    if (this.query) recount(this.doc);
  }

  /** Writes in its cells. `picked`: the block that is picked then. */
  edit(edits: readonly CellEdit[], picked?: Rectangle) {
    this.doc.write(this.text.set(edits));
    if (picked) this.pick(pickOf(picked.x, picked.y, picked.width, picked.height));
  }

  pick(selection: GridSelection) {
    this.state.setState({ selection });
  }

  private stretch(along: "row" | "column") {
    return stretchOf(this.state.getState().selection, this.text, along);
  }

  insert(along: "row" | "column", side: "before" | "after") {
    const { from, to } = this.stretch(along);
    const at = side === "before" ? from : to;
    this.doc.write(along === "row" ? this.text.insertRows(at, to - from) : this.text.insertColumns(at, to - from));
    this.pick(along === "row" ? pickOf(0, at, Math.max(1, this.text.width), to - from) : pickOf(at, 0, to - from, Math.max(1, this.text.rows)));
  }

  remove(along: "row" | "column") {
    const { selection } = this.state.getState();
    const span = this.stretch(along);
    const [x, y] = selection.current?.cell ?? [0, 0];
    this.doc.write(along === "row" ? this.text.deleteRows(span) : this.text.deleteColumns(span));
    this.go(...(along === "row" ? ([span.from, x] as const) : ([y, span.from] as const)));
  }

  /** Undone, or done again, the cells that changed are picked. */
  back(way: "undo" | "redo") {
    const before = this.text;
    let [top, bottom, left, right] = [Infinity, -1, Infinity, -1];
    const stop = this.doc.hear((changes) =>
      changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        // What went away was a cell of the text there was.
        const [text, start, end] = toB > fromB ? [this.text, fromB, toB] : [before, fromA, toA];
        const from = text.placeOf(start);
        const to = text.placeOf(end);
        // Whole rows are gone to by their first cell.
        const column = from.row === to.row ? to.column : 0;
        [top, bottom, left, right] = [Math.min(top, from.row), Math.max(bottom, from.row), Math.min(left, column), Math.max(right, column)];
      }),
    );
    this.doc[way]();
    stop();
    if (bottom < 0) return;
    this.pick(pickOf(left, top, right - left + 1, bottom - top + 1));
    this.page?.show(top, left);
  }

  private go(row: number, column: number) {
    this.pick(pickOf(column, row));
    this.page?.show(row, column);
  }

  goTo(line: number) {
    this.go(this.text.rowAt(line), this.state.getState().selection.current?.cell[0] ?? 0);
  }

  /* What is looked for. */

  picked(): string {
    const { current } = this.state.getState().selection;
    if (!current || current.range.width * current.range.height > 1) return "";
    const value = this.text.value(current.cell[1], current.cell[0]);
    return value.includes("\n") ? "" : value;
  }

  find(query: string, go: boolean): { at: number; count: number } | null {
    this.query = query;
    if (!query) return this.leave(), null;
    const places = this.places(query.toLowerCase());
    const [column, row] = this.state.getState().selection.current?.cell ?? [0, 0];
    let at = places.findIndex(([y, x]) => y === row && x === column);
    if (go && at < 0) {
      at = places.findIndex(([y, x]) => y > row || (y === row && x >= column));
      if (at < 0 && places.length > 0) at = 0;
      if (at >= 0) this.go(...places[at]!);
    }
    this.state.setState({ found: { places, keys: new Set(places.map((place) => keyOf(...place))), at } });
    return { at: at + 1, count: places.length };
  }

  private places(query: string): Place[] {
    const places: Place[] = [];
    for (let row = 0; row < this.text.rows && places.length < COUNTED; row += 1) {
      if (!this.text.may(row, query)) continue;
      this.text.cells(row).forEach(({ value }, column) => value.toLowerCase().includes(query) && places.push([row, column]));
    }
    return places.slice(0, COUNTED);
  }

  step(by: 1 | -1) {
    const { found, selection } = this.state.getState();
    if (!found || found.places.length === 0) return;
    const [column, row] = selection.current?.cell ?? [0, 0];
    const { places } = found;
    let next = found.at >= 0 ? found.at + by : by > 0 ? places.findIndex(([y, x]) => y > row || (y === row && x > column)) : places.findLastIndex(([y, x]) => y < row || (y === row && x < column));
    if (next < 0) next = by > 0 && found.at < 0 ? 0 : places.length - 1;
    if (next >= places.length) next = 0;
    this.go(...places[next]!);
  }

  replace(words: string, all: boolean) {
    const { found } = this.state.getState();
    if (!found) return;
    if (!all && found.at < 0) return this.step(1);
    const query = new RegExp(this.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const edits = (all ? found.places : [found.places[found.at]!]).map(([row, column]) => ({ row, column, value: this.text.value(row, column).replace(query, () => words) }));
    this.edit(edits);
    if (!all) this.step(1);
  }

  leave() {
    this.query = "";
    this.state.setState({ found: null });
  }

  focus() {
    this.page?.focus();
  }

  widen(column: number, width: number) {
    this.state.setState(({ widths }) => ({ widths: { ...widths, [column]: width } }));
  }

  end() {
    this.stop();
    this.calc.end();
  }
}

export const isMarked = (found: Sheeted["found"], row: number, column: number): "one" | "now" | null => {
  const key = keyOf(row, column);
  if (!found?.keys.has(key)) return null;
  const now = found.places[found.at];
  return now && keyOf(...now) === key ? "now" : "one";
};

const sheets = new Map<string, Sheet>();

export function sheetOf(doc: Doc, name: string): Sheet {
  const held = sheets.get(doc.key) ?? new Sheet(doc, name);
  sheets.set(doc.key, held);
  return held;
}

onFileClosed((key) => {
  sheets.get(key)?.end();
  sheets.delete(key);
});
