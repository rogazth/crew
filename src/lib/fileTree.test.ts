import { describe, expect, it } from "vitest";
import { foldersTo, isWithin, within } from "./filePlace";
import { rowsOf, sameEntries, treeMove, typedRow, type TreeRow } from "./fileTree";
import type { FolderEntry } from "./protocol";

const entry = (path: string, dir = false, ignored = false): FolderEntry => ({ name: path.split("/").at(-1)!, path, dir, ignored });
const listed = {
  "/w": [entry("/w/docs", true), entry("/w/src", true), entry("/w/README.md")],
  "/w/src": [entry("/w/src/lib", true), entry("/w/src/main.ts")],
};
const paths = (rows: TreeRow[]) => rows.map(({ entry, depth }) => `${depth} ${entry.path}`);

describe("the rows of a tree", () => {
  it("has what is in an open folder under it", () => {
    expect(paths(rowsOf("/w", listed, { "/w/src": true }))).toEqual(["0 /w/docs", "0 /w/src", "1 /w/src/lib", "1 /w/src/main.ts", "0 /w/README.md"]);
  });
  it("says which are waited for, and keeps what is open in a closed one to itself", () => {
    expect(rowsOf("/w", listed, { "/w/docs": true })[0]).toMatchObject({ open: true, waiting: true });
    expect(rowsOf("/w", listed, { "/w/src/lib": true })).toHaveLength(3);
  });
  it("is the same list only when each row would draw the same", () => {
    expect(sameEntries(listed["/w"], structuredClone(listed["/w"]))).toBe(true);
    expect(sameEntries(listed["/w"], [entry("/w/docs", true, true), ...listed["/w"].slice(1)])).toBe(false);
    expect(sameEntries(undefined, [])).toBe(false);
  });
});

describe("the keys of a tree", () => {
  const rows = rowsOf("/w", listed, { "/w/src": true });
  const move = (key: string, at: number) => treeMove(key, rows, at, 2);
  it("opens, goes in, goes out and closes with the arrows", () => {
    expect(move("ArrowRight", 0)).toEqual({ turn: 0, open: true });
    expect(move("ArrowRight", 1)).toEqual({ go: 2 });
    expect(move("ArrowRight", 4)).toBeNull();
    expect(move("ArrowLeft", 3)).toEqual({ go: 1 });
    expect(move("ArrowLeft", 1)).toEqual({ turn: 1, open: false });
    expect(move("ArrowLeft", 0)).toBeNull();
  });
  it("stops at its ends", () => {
    expect(move("ArrowDown", 4)).toEqual({ go: 4 });
    expect(move("ArrowDown", -1)).toEqual({ go: 0 });
    expect(move("ArrowUp", 0)).toEqual({ go: 0 });
    expect(move("PageDown", 1)).toEqual({ go: 3 });
    expect(treeMove("End", [], -1, 2)).toBeNull();
  });
  it("goes to what is typed", () => {
    expect(typedRow("re", rows, 0)).toBe(4);
    expect(typedRow("l", rows, 4)).toBe(2);
    expect(typedRow("x", rows, 0)).toBe(-1);
    // Still typing the name it is on.
    expect(typedRow("sr", rows, 1)).toBe(1);
  });
});

describe("places", () => {
  it("knows what is in a folder", () => {
    expect(within("/w", "/w/a/b.ts")).toBe("a/b.ts");
    expect(within("/", "/etc")).toBe("etc");
    expect(isWithin("/w", "/wx/a.ts")).toBe(false);
    expect(isWithin("/w", "/w")).toBe(false);
    expect(foldersTo("/w", "/w/a/b/c.ts")).toEqual(["/w/a", "/w/a/b"]);
    expect(foldersTo("/w", "/x/a.ts")).toEqual([]);
  });
});
