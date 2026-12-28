import { expect, it } from "vitest";
import { further, LAST, MOST, opening, OPENS, STEP, within, type Range } from "./range";

const rows = Array.from({ length: 200 }, (_, at) => `${at}`);
const ends = (range: Range) => [within(rows, range)!.at(0), within(rows, range)!.at(-1)];

it("opens on the last rows, and takes what comes", () => {
  const range = opening(rows, null);
  expect(ends(range)).toEqual([`${200 - LAST}`, "199"]);
  expect(within([...rows, "new"], range)!.at(-1)).toBe("new");
});

it("starts whole when the chat was empty", () => {
  const range = opening([], null);
  expect(within(rows, range)).toHaveLength(200);
});

it("goes back to around the row that was being read, or to the end if it is gone", () => {
  expect(ends(opening(rows, "100"))).toEqual([`${100 - STEP}`, `${100 + OPENS}`]);
  expect(opening(rows, "gone")).toEqual(opening(rows, null));
});

it("goes further at either end, until there is no more", () => {
  const range = opening(rows, "100");
  expect(ends(further(rows, range, "top"))).toEqual([`${100 - 2 * STEP}`, `${100 + OPENS}`]);
  expect(ends(further(rows, range, "end"))[1]).toBe(`${100 + OPENS + STEP}`);
  expect(further(rows, { from: "0", to: null }, "top")).toEqual({ from: "0", to: null });
  expect(further(rows, { from: "9", to: "190" }, "end").to).toBeNull();
});

it("never draws too many: the ones farthest from the reader go", () => {
  const many = Array.from({ length: 1000 }, (_, at) => `${at}`);
  let range = opening(many, null);
  for (let at = 0; at < 30; at += 1) range = further(many, range, "top");
  expect(within(many, range)).toHaveLength(MOST);
  const top = Number(range.from);
  range = further(many, range, "end");
  expect(within(many, range)).toHaveLength(MOST);
  expect(range.from).toBe(`${top + STEP}`);
  for (let at = 0; at < 60; at += 1) range = further(many, range, "end");
  expect(range.to).toBeNull();
});

it("always has a last row while there are later ones to come", () => {
  const range = opening(rows, "190", true);
  expect(range.to).toBe("199");
  expect(further(rows, range, "end", true)).toBe(range);
  expect(further([...rows, "200"], range, "end", true).to).toBe("200");
  expect(further(rows, range, "end").to).toBeNull();
});

it("says when its rows are no longer there", () => {
  expect(within(["a"], { from: "gone", to: null })).toBeNull();
});
