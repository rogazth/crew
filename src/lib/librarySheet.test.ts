import { expect, test } from "vitest";
import { sheetFor, toneOf } from "./librarySheet";

const inks = (name: string, words: string) => sheetFor(name, words).bars;

test("a file has the colour of its kind", () => {
  expect(["a.pdf", "a.XLSX", "a.md", "a.key", "a.tsx", "a.tar.gz", "a.mp3", "a.mov", "a.png", "Makefile"].map(toneOf)).toEqual(["pdf", "sheet", "doc", "slides", "code", "pack", "sound", "film", "picture", "other"]);
});

test("a page has its titles, its lists, and its paragraphs as long as they are", () => {
  const bars = inks("a.md", `# Trip\n\n${"word ".repeat(20)}\n\n- Fly\n`);
  expect(bars.map(({ ink }) => ink)).toEqual(["strong", "soft", "soft", "soft", "soft"]);
  const [, first, second, dot, item] = bars;
  expect(first!.w).toBe(32);
  expect(second!.w).toBeLessThan(32);
  expect([dot!.w, item!.x > dot!.x, item!.y === dot!.y]).toEqual([2, true, true]);
});

test("a table has its columns, and numbers end together", () => {
  const bars = inks("a.csv", "Item,Price\nCabinets,2400\nTap,95\n");
  const ends = bars.filter((_, at) => at % 2 === 1).map(({ x, w }) => Math.round(x + w));
  expect(bars).toHaveLength(6);
  expect(new Set(ends).size).toBe(1);
});

test("code goes in where it does", () => {
  const [one, two, three] = inks("a.py", "def a():\n    return 1\nb\n");
  expect([one!.x < two!.x, one!.x === three!.x]).toEqual([true, true]);
});

test("nothing is drawn past the sheet, whatever it says", () => {
  for (const [name, words] of [["a.md", "x".repeat(3000)], ["a.md", "# T\n".repeat(50)], ["a.ts", `${" ".repeat(90)}x\n`.repeat(90)], ["a.csv", `${"a,".repeat(30)}\n`.repeat(40)], ["a.csv", ""], ["a.pdf", ""], ["a", ""]] as const) {
    const { height, bars } = sheetFor(name, words);
    for (const { x, y, w, h } of bars) expect(x >= 10 && w > 0 && x + w <= 42.2 && y + h <= height - 14, `${name} ${x} ${y} ${w} ${h}`).toBe(true);
  }
});
