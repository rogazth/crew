import { isFormula } from "./formulaRefs";
import type { Calc } from "./calc";
import { countsAs, type SheetText } from "./sheetText";

/** The cells a grid draws (kit/sheet/Grid.tsx). Another one each time anything in it is different. */
export type SheetSource = {
  rows: number;
  width: number;
  /** What was typed in it. */
  written: (row: number, column: number) => string;
  /** What it comes to. */
  shown: (row: number, column: number) => string;
  /** A number, which goes to the right. */
  counts: (row: number, column: number) => boolean;
  strong?: (row: number, column: number) => boolean;
  /** Once what `shown` was asked for is known. */
  settled?: () => Promise<void>;
};

export function textSource(sheet: SheetText, calc: Calc): SheetSource {
  const written = (row: number, column: number) => sheet.value(row, column);
  const shown = (row: number, column: number) => {
    const value = written(row, column);
    return isFormula(value) ? calc.value(row, column) : value;
  };
  const named = namesItsColumns(sheet);
  return {
    rows: sheet.rows,
    width: sheet.width,
    written,
    shown,
    counts: (row, column) => typeof countsAs(shown(row, column)) === "number",
    strong: (row) => named && row === 0,
    settled: () => calc.settled(),
  };
}

/** Whether its first row says what is under it. */
function namesItsColumns(sheet: SheetText): boolean {
  const first = sheet.cells(0);
  return sheet.rows > 1 && first.length > 1 && first.every(({ value }) => value !== "" && !isFormula(value) && typeof countsAs(value) !== "number");
}
