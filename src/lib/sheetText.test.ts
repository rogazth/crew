import { EditorState, Text, type ChangeSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { copiedCells, countsAs, pastedCells, separatorOf, SheetText, type Separator } from "./sheetText";

const doc = (text: string) => Text.of(text.split("\n"));
const sheet = (text: string, by: Separator = ",") => new SheetText(doc(text), by);
const rows = (one: SheetText) => Array.from({ length: one.rows }, (_, row) => one.cells(row).map(({ value }) => value));
const after = (one: SheetText, changes: ChangeSpec[]) => EditorState.create({ doc: one.doc }).update({ changes }).state.doc.toString();

describe("reading", () => {
  it("parts rows and cells", () => {
    expect(rows(sheet("a,b\n1,2\n"))).toEqual([["a", "b"], ["1", "2"]]);
    expect(rows(sheet("a,b\n\n1,2"))).toEqual([["a", "b"], [""], ["1", "2"]]);
    expect(sheet("").rows).toBe(0);
    expect(sheet("a\n1,2,3").width).toBe(3);
  });

  it("reads quotes, and lines inside them", () => {
    const one = sheet('a,"x, ""y""\nz",c\n1,"2",3\n');
    expect(rows(one)).toEqual([["a", 'x, "y"\nz', "c"], ["1", "2", "3"]]);
    expect(one.placeOf(doc('a,"x, ""y""\nz",c\n1,').length)).toEqual({ row: 1, column: 1 });
    expect(one.rowAt(2)).toBe(0);
    expect(one.rowAt(3)).toBe(1);
  });

  it("takes a quote that never ends for a letter", () => {
    expect(rows(sheet('a,"b\nc,d\n"",e'))).toEqual([["a", '"b'], ["c", "d"], ["", "e"]]);
    expect(rows(sheet('5" pipe,x'))).toEqual([['5" pipe', "x"]]);
  });

  it("finds what parts the cells", () => {
    expect(separatorOf("a.csv", doc("a;b\n1,5;2"))).toBe(";");
    expect(separatorOf("a.csv", doc('name,said\nx,"a;b;c"'))).toBe(",");
    expect(separatorOf("a.csv", doc("a\tb\n1\t2"))).toBe("\t");
    expect(separatorOf("a.tsv", doc("a,b"))).toBe("\t");
    expect(separatorOf("a.csv", doc("one\ntwo"))).toBe(",");
    expect(separatorOf("a.csv", doc("sep=|\na,b"))).toBe("|");
  });
});

describe("writing", () => {
  it("changes only that cell", () => {
    const one = sheet('id,"name",n\n007,"Ana",1\n');
    expect(after(one, one.set([{ row: 1, column: 2, value: "2" }]))).toBe('id,"name",n\n007,"Ana",2\n');
    expect(after(one, one.set([{ row: 1, column: 1, value: "Eva" }]))).toBe('id,"name",n\n007,"Eva",1\n');
    expect(after(one, one.set([{ row: 1, column: 0, value: "a,b" }]))).toBe('id,"name",n\n"a,b","Ana",1\n');
    expect(one.set([{ row: 1, column: 0, value: "007" }])).toEqual([]);
  });

  it("goes past what there is", () => {
    const one = sheet("a,b\n1,2");
    expect(after(one, one.set([{ row: 0, column: 3, value: "d" }]))).toBe("a,b,,d\n1,2");
    expect(after(one, one.set([{ row: 3, column: 1, value: "x" }]))).toBe("a,b\n1,2\n,\n,x");
    expect(one.set([{ row: 9, column: 9, value: "" }])).toEqual([]);
    expect(after(sheet(""), sheet("").set([{ row: 0, column: 1, value: "x" }]))).toBe(",x\n");
    expect(after(sheet("a\n"), sheet("a\n").set([{ row: 1, column: 0, value: "b" }]))).toBe("a\nb\n");
  });

  it("keeps the line ends of a file with several kinds", () => {
    const one = sheet("a,b\r\n1,2\r\n");
    expect(rows(one)[1]).toEqual(["1", "2"]);
    expect(after(one, one.set([{ row: 1, column: 1, value: "3" }, { row: 2, column: 0, value: "x" }]))).toBe("a,b\r\n1,3\r\nx,\r\n");
    expect(after(one, one.insertRows(1, 1))).toBe("a,b\r\n,\r\n1,2\r\n");
  });

  it("puts rows and columns in and out, and the formulas follow", () => {
    const one = sheet("a,b,c\n1,2,=A2+B2\n3,4,=A3+B3\n,,=SUM(C2:C3)");
    expect(after(one, one.insertRows(2, 1))).toBe("a,b,c\n1,2,=A2+B2\n,,\n3,4,=A4+B4\n,,=SUM(C2:C4)");
    expect(after(one, one.deleteRows({ from: 1, to: 2 }))).toBe("a,b,c\n3,4,=A2+B2\n,,=SUM(C2:C2)");
    expect(after(one, one.deleteRows({ from: 3, to: 4 }))).toBe("a,b,c\n1,2,=A2+B2\n3,4,=A3+B3");
    expect(after(one, one.deleteRows({ from: 0, to: 4 }))).toBe("");
    expect(after(one, one.insertColumns(1, 1))).toBe("a,,b,c\n1,,2,=A2+C2\n3,,4,=A3+C3\n,,,=SUM(D2:D3)");
    expect(after(one, one.deleteColumns({ from: 0, to: 1 }))).toBe("b,c\n2,=#REF!+A2\n4,=#REF!+A3\n,=SUM(B2:B3)");
    expect(after(one, one.deleteColumns({ from: 2, to: 3 }))).toBe("a,b\n1,2\n3,4\n,");
  });
});

it("reads what is pasted, and what it copied", () => {
  expect(pastedCells('a\tb\r\n1\t"x\ny"\r\n')).toEqual([["a", "b"], ["1", "x\ny"]]);
  const cells = [["a\tb", 'say "hi"'], ["", "1\n2"]];
  expect(pastedCells(copiedCells(cells))).toEqual(cells);
});

it("counts numbers, and not codes", () => {
  expect(["12", "-1.5", "1,234.5", "10%", "TRUE", "007", "0.5", "9007199254740993123", "2026-01-01", "", "."].map(countsAs)).toEqual([12, -1.5, 1234.5, 0.1, true, "007", 0.5, "9007199254740993123", "2026-01-01", null, "."]);
});

it("opens a large one at once", () => {
  const one = sheet(Array.from({ length: 100_000 }, (_, at) => `000${at},Person ${at},City,12.50,3,2026-01-01,9007199254740993,"a note, ${at}"`).join("\n"));
  const again = new SheetText(one.doc, ",");
  const changes = again.insertColumns(2, 1);
  const state = EditorState.create({ doc: one.doc });
  state.update({ changes });
  expect(again.rows).toBe(100_000);
});
