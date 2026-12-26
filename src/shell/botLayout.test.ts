import { describe, expect, it } from "vitest";
import { cellAt, cellUnder, CELL, columnsIn, GAP, gridHeight, gridIn, ROW, rowUnder, stepped, UNDER } from "./botLayout";

describe("the grid", () => {
  it("has three columns at the sidebar's own width, two when it is narrow and four when it is wide", () => {
    expect([220, 272, 400].map((sidebar) => columnsIn(sidebar - 18))).toEqual([2, 3, 4]);
  });

  it("takes no room with nothing in it, and a row more once one is full", () => {
    const grid = gridIn(254);
    expect(gridHeight(0, grid)).toBe(0);
    expect(gridHeight(3, grid)).toBe(CELL + UNDER);
    expect(gridHeight(4, grid)).toBe(CELL * 2 + GAP + UNDER);
  });

  it("says which place a point is over: the middle of each cell is its own, and past the last is the last", () => {
    const grid = gridIn(254);
    for (const at of [0, 2, 3, 4]) {
      const { x, y } = cellAt(at, grid);
      expect(cellUnder(x + grid.width / 2, y + CELL / 2, 5, grid)).toBe(at);
    }
    expect(cellUnder(240, 150, 4, grid)).toBe(4);
    expect(cellUnder(-30, -200, 4, grid)).toBe(0);
  });
});

it("says which row one that is held is nearest to", () => {
  expect([-90, ROW * 0.4, ROW * 0.6, ROW * 9].map((y) => rowUnder(y, 3))).toEqual([0, 0, 1, 3]);
});

describe("a step with the keys", () => {
  it("goes through the featured, on to the list, and back", () => {
    expect(stepped(["a", "b"], ["c", "d"], "a", 1)).toEqual({ pinned: true, after: "b" });
    expect(stepped(["a", "b"], ["c", "d"], "b", 1)).toEqual({ pinned: false, after: null });
    expect(stepped(["a", "b"], ["c", "d"], "c", 1)).toEqual({ pinned: false, after: "d" });
    expect(stepped(["a", "b"], ["c", "d"], "d", -1)).toEqual({ pinned: false, after: null });
    expect(stepped(["a", "b"], ["c", "d"], "c", -1)).toEqual({ pinned: true });
  });

  it("stops at both ends", () => {
    expect(stepped(["a"], ["b"], "a", -1)).toBeNull();
    expect(stepped(["a"], ["b"], "b", 1)).toBeNull();
  });
});
