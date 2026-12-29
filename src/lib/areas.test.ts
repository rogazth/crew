import { expect, test } from "vitest";
import { areasOf, atLeast } from "./areas";

const ROOM = { x: 0, y: 0, width: 600, height: 400 };

test("each area is as large as its value, and together they fill the room", () => {
  const values = [6, 6, 4, 3, 2, 2, 1];
  const areas = areasOf(values, ROOM);
  expect(areas.map(({ width, height }) => Math.round((width * height) / 10_000))).toEqual(values);
  for (const { x, y, width, height } of areas) {
    expect(x + width).toBeLessThanOrEqual(600.001);
    expect(y + height).toBeLessThanOrEqual(400.001);
    expect(Math.max(width / height, height / width)).toBeLessThan(3);
  }
});

test("one has all of it, and none has nothing", () => {
  expect(areasOf([5], ROOM)).toEqual([ROOM]);
  expect(areasOf([], ROOM)).toEqual([]);
  expect(areasOf([1], { ...ROOM, width: 0 })).toEqual([{ x: 0, y: 0, width: 0, height: 0 }]);
});

test("none is laid thinner than can be touched, and what is large enough stays as it is", () => {
  expect(atLeast([900, 99, 1], 0.05)).toEqual([900, 99, 50]);
  expect(atLeast([60, 40], 0.05)).toEqual([60, 40]);
  // Where there is no room for so many, they are not made as large as the first.
  expect(Math.max(...atLeast([1000, 1, 1, 1], 0.9).slice(1))).toBeLessThan(200);
});
