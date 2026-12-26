import { expect, it } from "vitest";
import { inLines, isFileHref, picturePath, smallScale } from "./pictures";

const from = { cwd: "/work/app", home: "/home/ana" };

it("finds a file of the chat's machine however its path is written", () => {
  expect(picturePath("/tmp/a.png", from)).toBe("/tmp/a.png");
  expect(picturePath("file:///tmp/a%20b.png", from)).toBe("/tmp/a b.png");
  expect(picturePath("~/shots/a.webp", from)).toBe("/home/ana/shots/a.webp");
  expect(picturePath("./out/../a.SVG", from)).toBe("/work/app/a.SVG");
  expect(picturePath("/tmp/100%.png", from)).toBe("/tmp/100%.png");
});

it("waits for the home or the folder that a path needs", () => {
  expect(picturePath("~/a.png", { ...from, home: null })).toBeNull();
  expect(picturePath("a.png", { ...from, cwd: null })).toBeNull();
});

it("takes nothing of the web, nor what is no picture, for a file", () => {
  for (const href of ["https://a.com/a.png", "HTTP://a.com/a.png", "data:image/png;base64,aa", "file://server/a.png", "crew:/a.png", "/tmp/a.mp4", "/tmp/a", ""]) expect(isFileHref(href), href).toBe(false);
});

it("parts several by how many there are", () => {
  const lines = (many: number) => inLines(Array.from({ length: many })).map((line) => line.length);
  expect([1, 2, 3, 4, 5, 7].map(lines)).toEqual([[1], [2], [3], [2, 2], [3, 2], [3, 3, 1]]);
});

it("makes them as small as they are shown, and still sharp in a tile", () => {
  const made = (width: number, height: number) => [width, height].map((side) => Math.round(side * smallScale({ width, height }, 2)));
  expect(made(2560, 1600)).toEqual([768, 480]);
  expect(made(1400, 8400)).toEqual([264, 1584]);
  expect(made(4000, 360)).toEqual([1956, 176]);
  expect(made(1280, 60_000)[1]).toBe(2000);
  expect(made(32, 32)).toEqual([32, 32]);
});
