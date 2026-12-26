import { describe, expect, it } from "vitest";
import type { SearchHit } from "./protocol";
import { byChat, byFile, firstOf, rowsIn, withMore, type Section } from "./searchRows";

const hit = (sessionId: string, pos: number, at = pos): SearchHit => ({ sessionId, sessionName: sessionId, pos, id: `${sessionId}${pos}`, role: "user", at, snippet: "" });
const line = (at: number) => ({ line: at, preview: "", previewStart: 0, ranges: [] });
const said = (groups: ReturnType<typeof byChat>, late = ""): Section => ({ key: "m", of: "messages", title: "Messages", late, groups });
const files = (count: number, lines = 1): Section => ({
  key: "f",
  of: "files",
  title: "Files",
  late: "",
  groups: byFile("local", [], Array.from({ length: count }, (_, at) => ({ path: `/w/${at}`, relative: `${at}`, lines: Array.from({ length: lines }, (_, n) => line(n)) })), "1"),
});
const kinds = (sections: Section[], kind: "all" | "messages" | "files" = "all", open = {}) => rowsIn(sections, kind, open).map(({ is }) => is);

describe("what was found, by what it belongs to", () => {
  it("has each chat once, the one where it was said last first, and none that can't be gone to", () => {
    const chats = byChat([hit("a", 1), hit("b", 5), hit("a", 9), hit("gone", 99)], (id) => id !== "gone", "1");
    expect(chats.map(({ chat, hits }) => [chat, hits.map(({ pos }) => pos)])).toEqual([["a", [9, 1]], ["b", [5]]]);
  });
  it("has a file once, that has the name and says it", () => {
    const found = byFile("local", [{ path: "/w/b/x.ts", relative: "b/x.ts" }], [{ path: "/w/a.ts", relative: "a.ts", lines: [line(1)] }, { path: "/w/b/x.ts", relative: "b/x.ts", lines: [line(4)] }], "1");
    expect(found.map(({ path, folder, lines }) => [path, folder, lines.length])).toEqual([["/w/b/x.ts", "b", 1], ["/w/a.ts", "", 1]]);
  });
});

describe("what comes late", () => {
  it("goes at the end, and never between what is there", () => {
    const first = [said(byChat([hit("a", 1)], () => true, "1")), files(2)];
    const now = withMore(first, said(byChat([hit("c", 1)], () => true, "2"), "Messages on devbox"));
    expect(rowsIn(now, "all", {}).slice(0, rowsIn(first, "all", {}).length)).toEqual(rowsIn(first, "all", {}));
    expect(rowsIn(now, "all", {}).filter((row) => row.is === "head").map((row) => row.text)).toEqual(["Messages", "Files", "Messages on devbox"]);
    expect(kinds(now, "messages")).toEqual(["chat", "said", "chat", "said"]);
    expect(withMore(first, files(0))).toEqual(first);
  });
});

describe("another kind that comes later", () => {
  it("takes nothing from what was shown whole, and puts no title over it", () => {
    const first = [files(9, 5)];
    const now = withMore(first, said(byChat([hit("a", 1)], () => true, "2")));
    const rows = rowsIn(now, "all", {}, false);
    expect(rows.slice(0, 9 * 6)).toEqual(rowsIn(first, "all", {}, false));
    expect(rows.slice(9 * 6).map(({ is }) => is)).toEqual(["head", "chat", "said"]);
  });
});

describe("the rows", () => {
  it("show a part of each kind when there are both, and all of one alone", () => {
    const many = byChat(Array.from({ length: 7 }, (_, at) => hit("a", at)), () => true, "1");
    expect(kinds([said(many), files(9, 5)]).filter((is) => is === "line")).toHaveLength(12);
    expect(kinds([said(many), files(9, 5)]).filter((is) => is === "all")).toHaveLength(2);
    expect(kinds([files(9, 5)])).toHaveLength(9 * 6);
    expect(kinds([said(many)])).toEqual(["chat", ...Array(5).fill("said"), "rest"]);
    expect(kinds([said(many)], "messages", { "1 a": true })).toEqual(["chat", ...Array(7).fill("said")]);
  });
  it("start at the first thing found", () => {
    const chats = said(byChat([hit("a", 1)], () => true, "1"));
    expect(firstOf(rowsIn([chats, files(1)], "all", {}))).toBe(2);
    expect(firstOf(rowsIn([files(1)], "all", {}))).toBe(0);
    expect(firstOf([])).toBe(-1);
  });
});
