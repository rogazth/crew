import { describe, expect, it } from "vitest";
import { refOfCode, refOfLink, spotsOf } from "./fileRefs";

describe("a file someone writes of", () => {
  it("is what reads as a path, with its line", () => {
    expect(refOfCode("src/lib/tabs.ts")).toEqual({ path: "src/lib/tabs.ts" });
    expect(refOfCode("src/lib/tabs.ts:12")).toEqual({ path: "src/lib/tabs.ts", line: 12 });
    expect(refOfCode("/w/a b/c.ts:12:5")).toEqual({ path: "/w/a b/c.ts", line: 12, column: 5 });
    expect(refOfCode("tabs.ts:12-20")).toEqual({ path: "tabs.ts", line: 12 });
    expect(refOfCode("tabs.ts#L7-L9")).toEqual({ path: "tabs.ts", line: 7 });
    expect(refOfCode("main.c(3,4)")).toEqual({ path: "main.c", line: 3, column: 4 });
    for (const name of [".env", ".github/workflows/ci.yml", "Makefile", "package.json", "~/notes.md", "app/(shop)/[id]/page.tsx", "a.test.ts"]) expect(refOfCode(name), name).toEqual({ path: name });
  });
  it("is not what only has a dot or a mark", () => {
    for (const words of ["", "npm run dev", "useState", "foo()", "foo.bar()", "https://a.com/b.ts", "--config=a.json", "src/", "1.2.3", "a\nb.ts", "src/**/*.ts", "crew:abc", "//a.com/b.js", "0.5"]) expect(refOfCode(words), words).toBeNull();
  });
  it("is where a link goes, unless that is an address", () => {
    expect(refOfLink("/w/one%20two.md#L12")).toEqual({ path: "/w/one two.md", line: 12 });
    expect(refOfLink("file:///w/a.ts:3")).toEqual({ path: "/w/a.ts", line: 3 });
    expect(refOfLink("docs/A.md#files")).toEqual({ path: "docs/A.md" });
    for (const href of ["#files", "https://a.com", "mailto:a@b.c", "crew:1", "//a.com/x", "javascript:alert(1)", "docs/", ""]) expect(refOfLink(href), href).toBeNull();
  });
});

describe("where it may be", () => {
  const where = { cwd: "/w", home: "/home/me", touched: ["/w/repo/src/a.ts", "/other/src/a.ts", "repo/docs/b.md"] };
  it("starts from the chat's folder, and goes on with what the chat touched", () => {
    expect(spotsOf("src/a.ts", where)).toEqual(["/w/src/a.ts", "/w/repo/src/a.ts", "/other/src/a.ts"]);
    expect(spotsOf("b.md", where)).toEqual(["/w/b.md", "/w/repo/docs/b.md"]);
    expect(spotsOf("./src/../x.ts", where)).toEqual(["/w/x.ts"]);
  });
  it("looks in each repository of the workspace", () => {
    expect(spotsOf("src/a.ts", { cwd: "/w", home: null, repos: ["shop", "blog"] })).toEqual(["/w/src/a.ts", "/w/shop/src/a.ts", "/w/blog/src/a.ts"]);
  });
  it("is one place when it is said whole", () => {
    expect(spotsOf("/etc/../a.ts", where)).toEqual(["/a.ts"]);
    expect(spotsOf("~/a.ts", where)).toEqual(["/home/me/a.ts"]);
    expect(spotsOf("~/a.ts", { cwd: "/w", home: null })).toEqual([]);
  });
});
