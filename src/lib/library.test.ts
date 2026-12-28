import { expect, test } from "vitest";
import { byOrder, cameAt, extOf, freeName, kindOf, linesOf, nameParts, numbersIn, rowsOf, SORTS, sortOf, sortsIn, typesOf, type Order, type Sort } from "./library";

test("a name is cut before its extension, and one without has none", () => {
  expect(nameParts("trip.plan.md")).toEqual(["trip.plan", ".md"]);
  expect(nameParts("Makefile")).toEqual(["Makefile", ""]);
  expect(nameParts(".env")).toEqual([".env", ""]);
});

test("a name that is taken gets a number before its extension", () => {
  const taken = new Set(["a.md", "a-2.md", "b.old"]);
  expect([freeName((one) => taken.has(one), "a.md"), freeName((one) => taken.has(one), "c.md"), freeName((one) => taken.has(one), "b.old", true)]).toEqual(["a-3.md", "c.md", "b.old-2"]);
});

test("files are put in order as crewd does: with no case or accents, and among those alike the last one first", () => {
  const file = (id: string, name: string, size: number, sentAt: number) => ({ id, name, size, sentAt });
  const files = [file("f1", "b.md", 30, 1), file("f2", "Écrit.md", 10, 2), file("f3", "a.md", 20, 3), file("f4", "A.md", 20, 3)];
  const ids = (order: Order) => files.toSorted(byOrder(order)).map(({ id }) => id).join();
  expect([ids("last"), ids("name"), ids("size")]).toEqual(["f4,f3,f2,f1", "f4,f3,f1,f2", "f1,f4,f3,f2"]);
});

test("today says the hour, and any other day which it was", () => {
  const now = new Date(2026, 11, 27, 9).getTime();
  expect([cameAt(new Date(2026, 11, 27, 8, 5).getTime(), now), cameAt(new Date(2026, 11, 26, 8).getTime(), now)]).toEqual(["8:05 am", "Yesterday"]);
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
