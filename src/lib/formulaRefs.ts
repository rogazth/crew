/** The cells a formula names, moved in its own text: the rest of it stays as it was written. */

export const isFormula = (value: string): boolean => value.length > 1 && value.startsWith("=");

/** Rows or columns that come (`by` over 0) or go at a place. */
export type Move = { along: "row" | "column"; at: number; by: number };

const CELL = String.raw`\$?[A-Z]{1,3}\$?\d{1,7}`;
/** What is between quotes is not looked in. */
const NAMED = new RegExp(String.raw`"(?:[^"]|"")*"|(?<![\w.$])(?:(${CELL})(?::(${CELL}))?|(\$?[A-Z]{1,3}):(\$?[A-Z]{1,3})|(\$?\d{1,7}):(\$?\d{1,7}))(?![\w(.!])`, "gi");

export function columnName(column: number): string {
  let name = "";
  for (let left = column + 1; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
}

const columnOf = (name: string): number => [...name.toUpperCase()].reduce((all, letter) => all * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** One end of what is named. A whole column has no row, and a whole row no column. */
type End = { column: number | null; row: number | null; fixedColumn: boolean; fixedRow: boolean };

function endOf(text: string): End {
  const [, dollar, letters, other, digits] = /^(\$?)([A-Z]*)(\$?)(\d*)$/i.exec(text)!;
  const [column, row] = [letters ? columnOf(letters) : null, digits ? Number(digits) - 1 : null];
  return { column, row, fixedColumn: column !== null && dollar === "$", fixedRow: row !== null && (column === null ? dollar === "$" : other === "$") };
}

const textOf = ({ column, row, fixedColumn, fixedRow }: End): string => (column === null ? "" : (fixedColumn ? "$" : "") + columnName(column)) + (row === null ? "" : (fixedRow ? "$" : "") + (row + 1));

function eachRef(formula: string, act: (from: End, to: End | null) => [End, End | null] | null): string {
  return formula.replace(NAMED, (whole, one?: string, other?: string, left?: string, right?: string, top?: string, foot?: string) => {
    const [from, to] = [one ?? left ?? top, other ?? right ?? foot];
    if (!from) return whole;
    const next = act(endOf(from), to ? endOf(to) : null);
    if (!next) return "#REF!";
    const said = textOf(next[0]) + (next[1] ? `:${textOf(next[1])}` : "");
    return said === whole.toUpperCase() ? whole : said;
  });
}

/** As when it is copied to another cell: what has no $ goes along. */
export function shiftRefs(formula: string, rows: number, columns: number): string {
  if (rows === 0 && columns === 0) return formula;
  const shift = (end: End): End | null => {
    const column = end.column === null || end.fixedColumn ? end.column : end.column + columns;
    const row = end.row === null || end.fixedRow ? end.row : end.row + rows;
    return (column ?? 0) < 0 || (row ?? 0) < 0 ? null : { ...end, column, row };
  };
  return eachRef(formula, (from, to) => {
    const [a, b] = [shift(from), to && shift(to)];
    return a && (!to || b) ? [a, b] : null;
  });
}

/** As when rows or columns come or go: it goes on naming what it named. */
export function moveRefs(formula: string, { along, at, by }: Move): string {
  /** `side`: which end of a range it is, which a row that goes makes shorter. */
  const move = (end: End, side: "from" | "to" | null): End | null => {
    const place = end[along];
    if (place === null || place < at) return end;
    if (by > 0 || place >= at - by) return { ...end, [along]: place + by };
    return side === null ? null : { ...end, [along]: side === "from" ? at : at - 1 };
  };
  return eachRef(formula, (from, to) => {
    if (!to) {
      const next = move(from, null);
      return next && [next, null];
    }
    const [a, b] = [move(from, "from")!, move(to, "to")!];
    return (a[along] ?? 0) > (b[along] ?? 0) ? null : [a, b];
  });
}
