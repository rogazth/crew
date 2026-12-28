import { ChangeSet, Text } from "@codemirror/state";
import { SheetCalc } from "./sheetCalc";
import { SheetText, type Separator } from "./sheetText";

/** Works out the formulas of one sheet, away from the window's thread: one of them can take as long as whoever wrote it wants. */

export type ToCalc = { is: "text"; lines: string; by: Separator } | { is: "change"; changes: unknown } | { is: "ask"; id: number; cells: readonly (readonly [row: number, column: number])[] };
export type Calculated = { id: number; values: string[] };

let doc = Text.empty;
let by: Separator = ",";
let calc: SheetCalc | null = null;

self.onmessage = ({ data }: MessageEvent<ToCalc>) => {
  if (data.is === "ask") {
    calc ??= new SheetCalc(new SheetText(doc, by));
    const values = data.cells.map(([row, column]) => calc!.shown(row, column));
    return self.postMessage({ id: data.id, values } satisfies Calculated);
  }
  if (data.is === "text") [doc, by] = [Text.of(data.lines.split("\n")), data.by];
  else doc = ChangeSet.fromJSON(data.changes).apply(doc);
  calc = null;
};
