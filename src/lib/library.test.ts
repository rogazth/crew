import { expect, test } from "vitest";
import { extOf, kindOf, linesOf, nameParts, numbersIn, rowsOf, shelvesOf, SORTS, sortOf, sortsIn, typesOf, type Sort } from "./library";

test("a name is cut before its extension, and one without has none", () => {
  expect(nameParts("trip.plan.md")).toEqual(["trip.plan", ".md"]);
  expect(nameParts("Makefile")).toEqual(["Makefile", ""]);
  expect(nameParts(".env")).toEqual([".env", ""]);
});

test("files are on a shelf by when they came", () => {
  const now = new Date(2026, 11, 27, 9).getTime();
  const at = (year: number, month: number, day: number, hour = 23) => ({ sentAt: new Date(year, month, day, hour).getTime() });
  const shelves = shelvesOf([at(2025, 10, 2), at(2026, 11, 26), at(2026, 11, 27, 1), at(2026, 11, 21), at(2026, 11, 20), at(2026, 10, 1)], now);
  expect(shelves.map(({ when }) => when)).toEqual(["Today", "Yesterday", "This week", "Earlier this month", "November", "November 2025"]);
});

test("they are parted only when there is more than one kind", () => {
  expect(sortsIn([{ name: "a.png" }, { name: "b.jpg" }])).toEqual([]);
  expect(sortsIn([{ name: "a.png" }, { name: "b.pdf" }])).toEqual(["all", "pictures", "documents"]);
});

test("a table keeps the commas and the lines a cell has", () => {
  expect(rowsOf('Item,Price\n"Cup, large",18\n"Two\nlines","a ""b"""\n')).toEqual([
    ["Item", "Price"],
    ["Cup, large", "18"],
    ["Two\nlines", 'a "b"'],
  ]);
  expect(rowsOf("a;b,c;d\n1;2;3")).toEqual([
    ["a", "b,c", "d"],
    ["1", "2", "3"],
  ]);
  expect(rowsOf("a,b\nc,d\ne,f", 2)).toHaveLength(2);
});

test("a column is of numbers when all it has are", () => {
  expect(numbersIn([["Item", "Price", "Ships", "Note"], ["Cup", "1,200.50 €", "Monday", ""], ["2 cups", "", "3", ""]])).toEqual([false, true, false, false]);
});

test("the first lines of a page are its words, without the marks", () => {
  expect(linesOf("---\nid: 1\n---\n# Lisbon\n\n- **Fly** on [Friday](http://a.b)\n\n---\n> Bring a coat")).toEqual([
    { title: true, text: "Lisbon" },
    { title: false, text: "• Fly on Friday" },
    { title: false, text: "Bring a coat" },
  ]);
});

test("asks a machine for a kind by the types that are of it", () => {
  const takes = (sort: Sort, type: string) => {
    const { only, except } = typesOf(sort);
    return (only?.includes(type) ?? true) && !(except?.includes(type) ?? false);
  };
  for (const type of ["png", "svg", "pdf", "md", "csv", "zip", "ts", ""])
    for (const sort of Object.keys(SORTS) as Sort[]) expect([type, sort, takes(sort, type)]).toEqual([type, sort, sort === "all" || sortOf(`a.${type}`) === sort]);
});

test("a long ending still says what the file is", () => {
  expect([extOf("notes.markdown"), kindOf("notes.markdown"), sortOf("notes.markdown")]).toEqual(["markdown", "text", "documents"]);
  expect(sortOf("sales.numbers")).toBe("documents");
});
