import { describe, expect, it } from "vitest";
import { findFiles, lineRuns, namedFiles } from "./fileFind";

const files = ["src/state/tabs.ts", "src/tabs/index.ts", "docs/tables.md", "src/shell/TabStrip.tsx", "notes/Índice.md"].map((relative) => ({ name: relative.split("/").at(-1)!, path: `/w/${relative}`, relative }));
const found = (query: string) => findFiles(query, files, 10).map(({ relative }) => relative);

describe("findFiles", () => {
  it("puts a name before a folder", () => {
    expect(found("tabs")[0]).toBe("src/state/tabs.ts");
    expect(found("tabs")).toContain("src/tabs/index.ts");
    expect(found("tabs/in")[0]).toBe("src/tabs/index.ts");
    expect(found("indice")).toEqual(["notes/Índice.md"]);
  });
  it("finds nothing for nothing", () => {
    expect(found(" ")).toEqual([]);
    expect(found("zzz")).toEqual([]);
  });
});

describe("namedFiles", () => {
  const named = (query: string) => namedFiles(query, files, 10).map(({ file, marks }) => [file.relative, marks.join()]);
  it("takes words and how they start, and not letters from here and there", () => {
    expect(named("strip")).toEqual([["src/shell/TabStrip.tsx", "3,4,5,6,7"]]);
    expect(named("ts")).toContainEqual(["src/shell/TabStrip.tsx", "0,3"]);
    expect(named("doc tab")).toEqual([["docs/tables.md", ""]]);
    expect(named("sesp")).toEqual([]);
    expect(findFiles("sesp", files, 10)).not.toEqual([]);
  });
});

describe("lineRuns", () => {
  it("marks what is in the part that shows", () => {
    const line = { line: 1, preview: "const Deploy = deploy", previewStart: 4, ranges: [[10, 16], [19, 25], [90, 96]] as [number, number][] };
    expect(lineRuns(line)).toEqual([
      { text: "const ", hit: false },
      { text: "Deploy", hit: true },
      { text: " = ", hit: false },
      { text: "deploy", hit: true },
    ]);
  });
});
