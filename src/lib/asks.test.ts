import { describe, expect, it } from "vitest";
import { answersOf, beside, changeView, isSaid, pressed, UNSAID, written } from "./asks";
import type { Question } from "./blocks";

describe("answering a question", () => {
  const one = { question: "Which?", header: "", multiSelect: false, options: [] } satisfies Question;
  const several = { ...one, question: "Which ones?", multiSelect: true };

  it("takes one answer, a choice or in words", () => {
    const picked = pressed(one, { picked: ["a"], other: "words" }, "b");
    expect(picked).toEqual({ picked: ["b"], other: "" });
    expect(written(one, picked, "c")).toEqual({ picked: [], other: "c" });
    expect(isSaid(written(one, UNSAID, " "))).toBe(false);
  });

  it("takes several, and words with them", () => {
    const said = written(several, pressed(several, pressed(several, UNSAID, "a"), "b"), "c ");
    expect(answersOf([one, several], [undefined, said])).toEqual({ "Which?": "", "Which ones?": "a, b, c" });
    expect(pressed(several, said, "a").picked).toEqual(["b"]);
  });

  it("keeps apart two that are asked with the same words", () => {
    expect(answersOf([one, one, several], [pressed(one, UNSAID, "left"), pressed(one, UNSAID, "down")])).toEqual({ "Which?": "left, down", "Which ones?": "" });
  });

  it("goes round its choices", () => {
    const sides = { ...one, options: [{ label: "a" }, { label: "b" }] };
    expect([beside(sides, "a", 1), beside(sides, "b", 1), beside(sides, "a", -1)]).toEqual(["b", "a", "b"]);
  });
});

it("says what a change would do, and what each answer does", () => {
  expect(changeView({ id: "1", kind: "workspaceRules", action: "add", body: "Never push", state: "pending" })).toMatchObject({ title: "Save a workspace rule", body: [{ text: "Never push" }], keep: "Don't save", make: "Save" });
  expect(changeView({ id: "1", kind: "description", action: "set", body: "new", before: "old", state: "pending" })).toMatchObject({ title: "Change its description", body: [{ text: "old", old: true }, { text: "new" }], keep: "Keep as is" });
});
