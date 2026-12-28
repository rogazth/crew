import { expect, test } from "vitest";
import { walk } from "./walk";

const path = (from: number, keys: string, way: Parameters<typeof walk>[2]) => keys.split(" ").reduce<(number | null)[]>((been, key) => [...been, walk(`Arrow${key}`, been.at(-1)!, way)], [from]).slice(1);

test("rows alone go down and up, and round", () => {
  const way = { all: 3, tiles: 0, cols: 0, last: 0 };
  expect(path(0, "Down Down Down Up", way)).toEqual([1, 2, 0, 2]);
  expect(walk("ArrowRight", 0, way)).toBeNull();
});

test("one line of tiles: across, down to the rows, and back to the tile it was on", () => {
  const way = { all: 10, tiles: 7, cols: 7, last: 3 };
  expect(path(0, "Right Left Left Right", way)).toEqual([1, 0, 6, 0]);
  expect(path(3, "Down Down Up Up", way)).toEqual([7, 8, 7, 3]);
  expect(path(3, "Up Down", way)).toEqual([9, 3]);
  expect(walk("ArrowLeft", 8, way)).toBeNull();
});

test("two lines of tiles: the second may not come so far", () => {
  const way = { all: 9, tiles: 6, cols: 4, last: 5 };
  expect(path(1, "Down Down", way)).toEqual([5, 6]);
  expect(walk("ArrowDown", 3, way)).toBe(5);
  expect(walk("ArrowUp", 5, way)).toBe(1);
});

test("tiles and nothing under them", () => {
  expect(walk("ArrowDown", 0, { all: 1, tiles: 1, cols: 5, last: 0 })).toBe(0);
});
