import { expect, it } from "vitest";
import { markdownReader, type Tokens } from "./markdown";
import { asCsv, asTabs, cellWords, nextSort, sorted } from "./table";

const wordsIn = (cell: string) => {
  const table = markdownReader()(`| a |\n|---|\n| ${cell} |\n`, false)[0] as Tokens.Table;
  return cellWords(table.rows[0]![0]!.tokens);
};
const by = (cells: string[], down = false) => sorted(cells.map((cell) => [cell]), { column: 0, down }).map((at) => cells[at]);

it("takes what a cell says and not how it was written", () => {
  expect(wordsIn("**Fast** and [small](https://a.b/c) `x|y`".replace("|", "\\|"))).toBe("Fast and small x|y");
  expect(wordsIn("R&amp;D ~~old~~ *new*")).toBe("R&D old new");
  expect(wordsIn("one<br>two<!-- three -->")).toBe("one\ntwo");
  expect(wordsIn("![A map](map.png)")).toBe("A map");
  expect(wordsIn("https://a.b/c")).toBe("https://a.b/c");
  expect(wordsIn("\\*as is\\*")).toBe("*as is*");
  expect(wordsIn("")).toBe("");
});

it("runs nothing in a spreadsheet, and leaves the numbers as they are", () => {
  const cells = (row: string[]) => asCsv([row]).slice(1, -2);
  expect(cells(["=1+1", "@SUM(A1)", "+cmd|x", "-A1", "-2+3", "＝1"])).toBe("'=1+1,'@SUM(A1),'+cmd|x,'-A1,'-2+3,'＝1");
  expect(cells(["-5", "-0.5", "+3", "-12%", "-$4.20", "-1.5e-3"])).toBe("-5,-0.5,+3,-12%,-$4.20,-1.5e-3");
  expect(cells(["-1,234.50", '=HYPERLINK("x")'])).toBe(`"-1,234.50","'=HYPERLINK(""x"")"`);
});

it("quotes what would break a line or a cell", () => {
  expect(asCsv([["a", "b,c"], ['say "hi"', "one\ntwo"]])).toBe('\ufeffa,"b,c"\r\n"say ""hi""","one\ntwo"\r\n');
  expect(asTabs([["a", "b,c"], ["=1", "x\ty"]])).toBe('a\tb,c\n=1\t"x\ty"');
});

it("sorts by what numbers are worth", () => {
  expect(by(["10", "9", "-3", "1,200"])).toEqual(["-3", "9", "10", "1,200"]);
  expect(by(["$1,200.50", "-$3", "$90"], true)).toEqual(["$1,200.50", "$90", "-$3"]);
  expect(by(["12 ms", "3 ms", "0", "101 ms"])).toEqual(["0", "3 ms", "12 ms", "101 ms"]);
  expect(by(["12,5 %", "3,75 %", "101 %"])).toEqual(["3,75 %", "12,5 %", "101 %"]);
  expect(by(["1.234,5", "1.300", "900"])).toEqual(["900", "1.234,5", "1.300"]);
  expect(by(["1.234", "1.3", "0.9"])).toEqual(["0.9", "1.234", "1.3"]);
});

it("sorts words as they are read, with the numbers in them", () => {
  expect(by(["file 10", "File 9", "élan", "zero", "echo"])).toEqual(["echo", "élan", "File 9", "file 10", "zero"]);
  expect(by(["2026-10-02", "2026-09-30"])).toEqual(["2026-09-30", "2026-10-02"]);
  expect(by(["v1.10", "v1.9"])).toEqual(["v1.9", "v1.10"]);
});

it("leaves what has nothing for the end either way, and equals as they were", () => {
  expect(by(["—", "2", "", "1"])).toEqual(["1", "2", "—", ""]);
  expect(by(["—", "2", "", "1"], true)).toEqual(["2", "1", "—", ""]);
  const rows = [["b", "1"], ["a", "1"], ["c", "0"]];
  expect(sorted(rows, { column: 1, down: true })).toEqual([0, 1, 2]);
  expect(sorted([["a"], []], { column: 3, down: false })).toEqual([0, 1]);
});

it("goes up, down, and back to how it was written", () => {
  const up = nextSort(null, 1);
  expect(up).toEqual({ column: 1, down: false });
  const down = nextSort(up, 1);
  expect(down).toEqual({ column: 1, down: true });
  expect(nextSort(down, 1)).toBeNull();
  expect(nextSort(down, 0)).toEqual({ column: 0, down: false });
  expect(sorted([["b"], ["a"]], null)).toEqual([0, 1]);
});
