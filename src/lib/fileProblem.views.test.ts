import { describe, expect, it } from "vitest";
import { mayOpenOut, NotRead, problemOf, problemText } from "./fileProblem";
import { typeOf, viewOf } from "./fileViews";

describe("viewOf", () => {
  it("says who shows a file by its name", () => {
    expect(["a.MP3", "a.mov", "a.pdf", "a.docx", "a.pptx", "a.xlsx"].map(viewOf)).toEqual(["sound", "film", "pdf", "word", "slides", "book"]);
    expect(["a.csv", "a.md", "a.png", "a.doc", "pdf"].map(viewOf)).toEqual([null, null, null, null, null]);
    expect([typeOf("a.mov"), typeOf("a.zip")]).toEqual(["video/mp4", ""]);
  });
});

describe("what could not be read", () => {
  it("is said, and may open in another app", () => {
    const problem = problemOf(new NotRead("password"));
    expect([problemText(problem), mayOpenOut(problem)]).toEqual(["This file has a password", true]);
    expect(problemOf(new Error("Too large once opened"))).toEqual({ is: "large" });
    expect(mayOpenOut({ is: "gone" })).toBe(false);
  });
});
