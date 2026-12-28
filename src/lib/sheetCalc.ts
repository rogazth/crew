import { collectDependencies, evaluateFormulaAst, FormulaError, FormulaParseError, isMatrix, parseFormula, traverseFormula, type FormulaAst, type FormulaCellEntry, type FormulaScalar, type FormulaValue, type FormulaWorkbookContext } from "@office-open/formula";
import { isFormula } from "./formulaRefs";
import { countsAs, type SheetText } from "./sheetText";

type Need = { fromRow: number; toRow: number; fromColumn: number; toColumn: number };
type Asked = { row: number; column: number; ast: FormulaAst | null; opened: boolean };

const SHEET = 0;
/** One that names cells by a text is worked out from inside another: so deep, and no more. */
const DEEP = 200;
const DATES = new Set(["DATE", "TODAY", "NOW", "EDATE", "EOMONTH", "DATEVALUE", "WORKDAY", "WORKDAY.INTL"]);

/** What the formulas of a sheet come to. Each is worked out once, when it is asked for or another one needs it. It reads nothing but the sheet. */
export class SheetCalc {
  private readonly done = new Map<number, FormulaScalar>();
  private readonly opened = new Set<number>();
  private readonly dates = new Set<number>();
  private readonly columns = new Map<number, FormulaScalar[]>();
  private readonly now = new Date();
  private depth = 0;
  private readonly book: FormulaWorkbookContext;

  constructor(private readonly sheet: SheetText) {
    this.book = {
      getSheetId: () => undefined,
      getSheetName: () => "Sheet1",
      getDefinedFormula: () => undefined,
      getTableName: () => undefined,
      getRowCount: () => sheet.rows,
      getColumnCount: () => sheet.width,
      getCell: (_, row, column) => ({ value: this.at(row - 1, column - 1) }),
      getCells: (_, { firstRow, lastRow, firstColumn, lastColumn }) => this.within({ fromRow: firstRow - 1, toRow: lastRow, fromColumn: firstColumn - 1, toColumn: lastColumn }),
      now: () => this.now,
    };
  }

  /** As it is shown. */
  shown(row: number, column: number): string {
    const value = this.at(row, column);
    if (value instanceof FormulaError) return value.value;
    if (value === null) return "";
    if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
    if (typeof value === "string") return value;
    if (this.dates.has(this.keyOf(row, column)) && value >= 1) return dateOf(value);
    return String(Number(value.toPrecision(12)));
  }

  private keyOf(row: number, column: number): number {
    return row * 100_000 + column;
  }

  private at(row: number, column: number): FormulaScalar {
    const written = this.sheet.value(row, column);
    if (!isFormula(written)) return countsAs(written);
    const key = this.keyOf(row, column);
    if (!this.done.has(key)) this.work(row, column);
    return this.done.get(key) ?? null;
  }

  private *within({ fromRow, toRow, fromColumn, toColumn }: Need): Iterable<FormulaCellEntry> {
    const last = Math.min(toRow, this.sheet.rows);
    const wide = Math.min(toColumn, this.sheet.width);
    for (let column = fromColumn; column < wide; column += 1) {
      const values = last - fromRow > 500 ? this.column(column) : null;
      for (let row = fromRow; row < last; row += 1) {
        const value = values?.[row] ?? this.at(row, column);
        if (value !== null) yield { row: row + 1, column: column + 1, value };
      }
    }
  }

  /** What a long column has: several formulas go through the same one. A formula in it is null, and is asked for. */
  private column(column: number): FormulaScalar[] {
    const held = this.columns.get(column);
    if (held) return held;
    const values = Array.from({ length: this.sheet.rows }, (_, row) => {
      const written = this.sheet.value(row, column);
      return isFormula(written) ? null : countsAs(written);
    });
    this.columns.set(column, values);
    return values;
  }

  /** What it needs first, one after another: a column that adds up along a hundred thousand rows is not a hundred thousand calls deep. */
  private work(row: number, column: number) {
    if (this.depth > DEEP) throw new RangeError("Too deep");
    this.depth += 1;
    const asked: Asked[] = [{ row, column, ast: null, opened: false }];
    try {
      while (asked.length > 0) {
        const one = asked.at(-1)!;
        const key = this.keyOf(one.row, one.column);
        if (one.opened) {
          asked.pop();
          if (!this.done.has(key)) this.done.set(key, this.valueOf(one));
          this.opened.delete(key);
          continue;
        }
        if (this.done.has(key) || this.opened.has(key)) {
          // It is asked for by what it needs itself.
          if (!this.done.has(key)) this.done.set(key, new FormulaError("#REF!"));
          asked.pop();
          continue;
        }
        one.opened = true;
        this.opened.add(key);
        try {
          one.ast = parseFormula(this.sheet.value(one.row, one.column));
        } catch (failure) {
          if (!(failure instanceof FormulaParseError)) throw failure;
          this.done.set(key, "#ERROR!");
          continue;
        }
        if (one.ast.kind === "call" && DATES.has(one.ast.name.toUpperCase())) this.dates.add(key);
        for (const need of needsOf(one.ast)) this.ask(need, asked);
      }
    } finally {
      this.depth -= 1;
    }
  }

  private ask({ fromRow, toRow, fromColumn, toColumn }: Need, asked: Asked[]) {
    const rows = this.sheet.formulaRows;
    for (let index = firstFrom(rows, fromRow); index < rows.length && rows[index]! < toRow; index += 1) {
      const row = rows[index]!;
      this.sheet.cells(row).forEach(({ value }, column) => {
        if (column >= fromColumn && column < toColumn && isFormula(value) && !this.done.has(this.keyOf(row, column))) asked.push({ row, column, ast: null, opened: false });
      });
    }
  }

  private valueOf({ row, column, ast }: Asked): FormulaScalar {
    try {
      const value: FormulaValue = evaluateFormulaAst(ast!, this.book, { sheet: SHEET, row: row + 1, column: column + 1 });
      const one = isMatrix(value) ? (value[0]?.[0] ?? null) : value;
      // An empty cell that is named is a nought.
      return one ?? 0;
    } catch {
      return new FormulaError("#VALUE!");
    }
  }
}

/** The first of them, in order, that is not before `from`. */
function firstFrom(rows: readonly number[], from: number): number {
  let [low, high] = [0, rows.length];
  while (low < high) {
    const half = (low + high) >> 1;
    if (rows[half]! < from) low = half + 1;
    else high = half;
  }
  return low;
}

function needsOf(ast: FormulaAst): Need[] {
  const needs: Need[] = [];
  traverseFormula(ast, (node) => {
    for (const { start, end } of node.kind === "reference" ? (node.reference?.areas ?? []) : []) {
      const [a, b] = [start, end ?? start];
      const [rowA, rowB] = [a, b].map((edge) => ("row" in edge ? edge.row : null));
      const [columnA, columnB] = [a, b].map((edge) => ("column" in edge ? edge.column : null));
      const between = (one: number | null | undefined, other: number | null | undefined) => (one == null || other == null ? [0, Infinity] : [Math.min(one, other) - 1, Math.max(one, other)]);
      const [fromRow, toRow] = between(rowA, rowB);
      const [fromColumn, toColumn] = between(columnA, columnB);
      needs.push({ fromRow: fromRow!, toRow: toRow!, fromColumn: fromColumn!, toColumn: toColumn! });
    }
  });
  if (needs.length > 0) return needs;
  return collectDependencies(ast).flatMap(({ target: { from, to = from } }) => (from && to ? [{ fromRow: from.row - 1, toRow: to.row, fromColumn: from.column - 1, toColumn: to.column }] : []));
}

/** A day as sheets count them, as it is written in a CSV. */
function dateOf(days: number): string {
  const [date, time] = new Date(Math.round((days - 25_569) * 86_400_000)).toISOString().split("T");
  return days % 1 === 0 ? date! : `${date} ${time!.slice(0, 5)}`;
}
