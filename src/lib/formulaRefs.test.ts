import { expect, it } from "vitest";
import { columnName, moveRefs, shiftRefs } from "./formulaRefs";

it("names columns", () => {
  expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
});

it("shifts what has no $", () => {
  expect(shiftRefs('=A1+$B$2+C$3+$D4+LOG10(A1)&"A1"', 1, 2)).toBe('=C2+$B$2+E$3+$D5+LOG10(C2)&"A1"');
  expect(shiftRefs("=SUM(A1:B2)+SUM(A:A)+SUM(1:1)", 1, 1)).toBe("=SUM(B2:C3)+SUM(B:B)+SUM(2:2)");
  expect(shiftRefs("=A1", -1, 0)).toBe("=#REF!");
});

it("goes on naming the same cells when rows come and go", () => {
  expect(moveRefs("=A1+a3+SUM(B1:B9)", { along: "row", at: 2, by: 2 })).toBe("=A1+A5+SUM(B1:B11)");
  expect(moveRefs("=A1+A5+SUM(B1:B9)", { along: "row", at: 2, by: -2 })).toBe("=A1+A3+SUM(B1:B7)");
  expect(moveRefs("=A3", { along: "row", at: 2, by: -1 })).toBe("=#REF!");
  expect(moveRefs("=SUM(A3:A4)", { along: "row", at: 2, by: -2 })).toBe("=SUM(#REF!)");
  expect(moveRefs("=SUM(A3:A9)", { along: "row", at: 6, by: -5 })).toBe("=SUM(A3:A6)");
  expect(moveRefs("=SUM($B:C)+$A$1", { along: "column", at: 1, by: 1 })).toBe("=SUM($C:D)+$A$1");
});
