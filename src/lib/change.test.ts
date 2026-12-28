import { expect, it } from "vitest";
import { sidesSeen } from "./change";

const drawn = (old: string, now: string) => sidesSeen([{ text: old, old: true }, { text: now }]).map((line) => ("text" in line ? `${line.side === "old" ? "-" : "+"}${line.text}` : `(${line.empty} empty)`));

it("starts at the edge that both sides share", () => {
  expect(drawn("    const a = 1;\n    return a;", "    return 1;")).toEqual(["-const a = 1;", "-return a;", "+return 1;"]);
  expect(drawn("\tif (a)\n\n\t\tb();\n", "\tb();\n")).toEqual(["-if (a)", "-", "-\tb();", "+b();"]);
});

it("draws a change that is only of blanks", () => {
  expect(drawn("        refund(order)", "refund(order)")).toEqual([`-${"\u00b7".repeat(8)}refund(order)`, "+refund(order)"]);
  expect(drawn("a b", "a\tb")).toEqual(["-a\u00b7b", "+a\u2192\tb"]);
  expect(drawn("a\r\n", "a\n")).toEqual(["-a[U+000D]", "+a"]);
  expect(drawn("a\n", "a")).toEqual(["-a", "-", "+a"]);
});

it("marks every line, and hides none", () => {
  expect(drawn("a", `a${"\n".repeat(20)}b`)).toEqual(["-a", "+a", "(19 empty)", "+b"]);
  expect(sidesSeen([{ text: "gone\n", old: true }])).toEqual([{ side: "old", text: "gone" }]);
});
