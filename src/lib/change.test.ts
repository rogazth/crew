import { expect, it } from "vitest";
import { sidesSeen } from "./change";

const drawn = (old: string, now: string) => sidesSeen([{ text: old, old: true }, { text: now }]).flatMap(({ pieces }) => pieces.map((piece) => ("text" in piece ? piece.text : `(${piece.empty} empty)`)));

it("starts at the edge that both sides share", () => {
  expect(drawn("    const a = 1;\n    return a;", "    return 1;")).toEqual(["\u2212 const a = 1;\n\u2212 return a;", "+ return 1;"]);
  expect(drawn("\tif (a)\n\n\t\tb();\n", "\tb();\n")).toEqual(["\u2212 if (a)\n\u2212 \n\u2212 \tb();", "+ b();"]);
});

it("draws a change that is only of blanks", () => {
  expect(drawn("        refund(order)", "refund(order)")).toEqual([`\u2212 ${"\u00b7".repeat(8)}refund(order)`, "+ refund(order)"]);
  expect(drawn("a b", "a\tb")).toEqual(["\u2212 a\u00b7b", "+ a\u2192\tb"]);
  expect(drawn("a\r\n", "a\n")).toEqual(["\u2212 a[U+000D]", "+ a"]);
  expect(drawn("a\n", "a")).toEqual(["\u2212 a\n\u2212 ", "+ a"]);
});

it("marks every line, and hides none", () => {
  expect(drawn("a", `a${"\n".repeat(20)}b`)).toEqual(["\u2212 a", "+ a", "(19 empty)", "+ b"]);
  expect(sidesSeen([{ text: "gone\n", old: true }]).map(({ pieces }) => pieces)).toEqual([[{ text: "\u2212 gone" }]]);
});
