import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { SheetCalc } from "./sheetCalc";
import { SheetText } from "./sheetText";

const calc = (lines: string[]) => new SheetCalc(new SheetText(Text.of(lines), ";"));
const last = (...lines: string[]) => calc(lines).shown(lines.length - 1, 0);

describe("what formulas come to", () => {
  it("adds, averages, chooses and joins", () => {
    const sheet = calc(["Name;Beds;Price", "North;4;2.5", "South;6;1.5", "=SUM(B2:B3);=AVERAGE(C2:C3);=IF(B2>5;1;0)", '=B2*C2;=IF(B3>5,"big","small");=A2&" "&B2', "=SUM(B:B);=MAX(B2:C3);=COUNTIF(B2:B3,\">4\")"]);
    expect([0, 1].map((column) => sheet.shown(3, column))).toEqual(["10", "2"]);
    expect([0, 1, 2].map((column) => sheet.shown(4, column))).toEqual(["10", "big", "North 4"]);
    expect([1, 2].map((column) => sheet.shown(5, column))).toEqual(["6", "1"]);
  });
  it("takes a code for text and an empty cell for nothing", () => {
    expect(last("007;1", "=SUM(A1:B1)")).toBe("1");
    expect(last("1;;3", "=AVERAGE(A1:C1)")).toBe("2");
    expect(last("1;;3", "=COUNTA(A1:C1)")).toBe("2");
    expect(last("1;;3", "=B1")).toBe("0");
  });
  it("shows its mistakes, and those that go round", () => {
    expect(last("1;0", "=A1/B1")).toBe("#DIV/0!");
    expect(last("1", "=NOPE(A1)")).toBe("#NAME?");
    expect(last("1", "=SUM(A1")).toBe("#ERROR!");
    expect(last("1", "=A2+1")).toBe("#REF!");
    expect(last("=A2", "=A1")).toBe("#REF!");
    expect(last("1;0", '=IFERROR(A1/B1,"none")')).toBe("none");
  });
  it("shows a day as one, and no crumbs of a sum", () => {
    expect(last("", "=DATE(2026,12,27)")).toBe("2026-12-27");
    expect(last("0.1;0.2", "=A1+B1")).toBe("0.3");
  });
  it("asks nothing outside of the sheet", () => {
    expect(last("", '=WEBSERVICE("https://example.com")')).toMatch(/^#/);
    expect(last("", '=IMAGE("https://example.com/a.png")')).toMatch(/^#/);
  });
  it("goes along a hundred thousand rows that lean on one another", () => {
    const sheet = calc(["1;1", ...Array.from({ length: 99_999 }, (_, row) => `1;=B${row + 1}+A${row + 2}`), "=SUM(A1:A100000);=SUM(B:B)"]);
    expect(sheet.shown(99_999, 1)).toBe("100000");
    expect(sheet.shown(100_000, 0)).toBe("100000");
  }, 20_000);
});
