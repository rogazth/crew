import { describe, expect, it } from "vitest";
import { excerptOf, runsOf } from "./runs";

/** What was looked for between brackets. */
const said = (runs: ReturnType<typeof runsOf>) => runs.map(({ text, hit }) => (hit ? `[${text}]` : text)).join("");
const found = (line: string) => said(excerptOf(line.replaceAll("[[", "\u{e000}").replaceAll("]]", "\u{e001}")));

it("cuts a text where its marks start and end", () => {
  expect(said(runsOf("Release notes", [0, 1, 8]))).toBe("[Re]lease [n]otes");
  expect(said(runsOf("Harbor", [3, 8, 9], 8))).toBe("[Ha]rbor");
  expect(runsOf("", [0])).toEqual([]);
});

describe("excerptOf", () => {
  it("marks every match, in one line", () => {
    expect(found("the [[walrus]] keeps\n\nthe ledger, says the [[walrus]]")).toBe("the [walrus] keeps the ledger, says the [walrus]");
  });

  it("starts a little before the first match, at a word", () => {
    expect(found("…so that nothing which was left half done ever ships: the [[migration]] first")).toBe("…done ever ships: the [migration] first");
    expect(found(`${"a".repeat(60)}[[b]]`)).toBe("…[b]");
  });

  it("keeps more before it where there is room", () => {
    const line = "so that nothing which was left half done ever ships: the \u{e000}migration\u{e001} first";
    expect(said(excerptOf(line, 60))).toBe("so that nothing which was left half done ever ships: the [migration] first");
  });

  it("leaves out the formatting, also half of it", () => {
    expect(found("## A **bold [[plan]]** with `code`")).toBe("A bold [plan] with code");
    expect(found("…docs](https://x.y/z) and the [[plan]]**")).toBe("…docs and the [plan]");
  });
});
