import { expect, it } from "vitest";
import { linesOfHunks, linesOfPatch } from "./diff";

const drawn = (patch: string) => linesOfPatch(patch).map((line) => `${line.side}:${"text" in line ? line.text : line.empty}`);

it("reads a change with no head", () => expect(drawn("- a\n+ b\n  c\n-- d")).toEqual(["old: a", "new: b", "same: c", "old:- d"]));

it("tells the head of each file from its lines", () => {
  expect(drawn("diff --git a/x b/x\nindex 12ab..34cd 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1 @@\n--- a comment\n+x\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-y")).toEqual([
    "part:diff --git a/x b/x", "part:index 12ab..34cd 100644", "part:--- a/x", "part:+++ b/x", "part:@@ -1,2 +1 @@", "old:-- a comment", "new:x",
    "part:--- a/y", "part:+++ b/y", "part:@@ -1 +1 @@", "old:y",
  ]); // prettier-ignore
});

it("takes the end of the last line for no line", () => {
  expect(linesOfHunks([{ before: "a\n", after: "b\n\n" }, { before: "", after: "c" }])).toEqual([{ side: "old", text: "a" }, { side: "new", text: "b" }, { side: "new", text: "" }, { side: "new", text: "c" }]);
});
