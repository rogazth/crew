import { describe, expect, it } from "vitest";
import { matchesWords, NO_RULE_DRAFTS, onIn, pendingRules, switched } from "./workspaceDialog";

const ALL = ["a", "b", "c"];

describe("onIn", () => {
  it("reads null as every workspace", () => {
    expect(onIn(null, "a")).toBe(true);
    expect(onIn(["b"], "a")).toBe(false);
    expect(onIn(["a", "b"], "a")).toBe(true);
  });
});

describe("switched", () => {
  it("turns an account in every workspace off here by naming the others", () => {
    expect(switched(null, "b", false, ALL)).toEqual(["a", "c"]);
  });

  it("keeps every workspace when switched on", () => {
    expect(switched(null, "b", true, ALL)).toBeNull();
  });

  it("goes back to every workspace once on names them all, the way Undo does", () => {
    expect(switched(switched(null, "b", false, ALL), "b", true, ALL)).toBeNull();
    expect(switched(["a", "c"], "b", true, ALL)).toBeNull();
    expect(switched(["a", "b", "c"], "b", true, ALL)).toBeNull();
  });

  it("adds and removes one workspace from a list, once", () => {
    expect(switched(["a"], "b", true, ALL)).toEqual(["a", "b"]);
    expect(switched(["a", "b"], "b", true, ALL)).toEqual(["a", "b"]);
    expect(switched(["a", "b"], "b", false, ALL)).toEqual(["a"]);
    expect(switched(["a"], "a", false, ALL)).toEqual([]);
  });
});

describe("pendingRules", () => {
  const rows = [
    { key: 1, text: "Ask first" },
    { key: 2, text: "Be brief" },
  ];
  it("counts an edit only when it changes its rule, and a new one only when it has words", () => {
    expect(pendingRules(NO_RULE_DRAFTS, rows)).toBe(0);
    expect(pendingRules({ edits: { 1: " Ask  first " }, fresh: [{ key: 9, text: "  " }] }, rows)).toBe(0);
    expect(pendingRules({ edits: { 1: "Ask before" }, fresh: [{ key: 9, text: "Say why" }] }, rows)).toBe(2);
  });
  it("forgets the edit of a rule no longer there", () => {
    expect(pendingRules({ edits: { 7: "Gone" }, fresh: [] }, rows)).toBe(0);
    expect(pendingRules({ edits: {}, fresh: [{ key: 9, text: "New" }] }, null)).toBe(1);
  });
});

describe("matchesWords", () => {
  it("finds each word whole, in any order, without case or accents", () => {
    expect(matchesWords("not", "Notion Personal maria@gmail.com")).toBe(true);
    expect(matchesWords("not", "Linear Account 1 maria@acme.com")).toBe(false);
    expect(matchesWords("acme slack", "Slack Acme maria@acme.slack.com")).toBe(true);
    expect(matchesWords("diseno", "Figma Diseño")).toBe(true);
    expect(matchesWords("  ", "anything")).toBe(true);
  });
});
