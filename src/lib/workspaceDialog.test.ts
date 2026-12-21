import { describe, expect, it } from "vitest";
import { bindingsFor, draftOn, holdsDraft, matchesWords, NO_RULE_DRAFTS, onIn, pendingRules, rulesToAdd, switched } from "./workspaceDialog";

const ALL = ["a", "b", "c"];
const EMPTY = { name: "", image: false, repos: 0, description: "", rules: 0, switched: 0 };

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

describe("draftOn", () => {
  it("starts with what a new workspace gets anyway", () => {
    expect(draftOn({ id: "x", workspaces: null }, {})).toBe(true);
    expect(draftOn({ id: "x", workspaces: ["a"] }, {})).toBe(false);
  });

  it("follows the person's switch", () => {
    expect(draftOn({ id: "x", workspaces: null }, { x: false })).toBe(false);
    expect(draftOn({ id: "x", workspaces: [] }, { x: true })).toBe(true);
  });
});

describe("bindingsFor", () => {
  const accounts = [
    { id: "global", workspaces: null },
    { id: "listed", workspaces: ["a"] },
    { id: "untouched", workspaces: ["b"] },
  ];

  it("writes nothing when nothing was switched", () => {
    expect(bindingsFor(accounts, {}, "new", [...ALL, "new"])).toEqual([]);
  });

  it("writes only the accounts switched away from their default", () => {
    expect(bindingsFor(accounts, { global: false, listed: true }, "new", [...ALL, "new"])).toEqual([
      { id: "global", workspaces: ["a", "b", "c"] },
      { id: "listed", workspaces: ["a", "new"] },
    ]);
  });

  it("makes an account listed in every other workspace one for every workspace when switched on", () => {
    expect(bindingsFor([{ id: "named", workspaces: ALL }], { named: true }, "new", [...ALL, "new"])).toEqual([{ id: "named", workspaces: null }]);
  });

  it("skips a choice that matches what it would get anyway", () => {
    expect(bindingsFor(accounts, { global: true, untouched: false }, "new", [...ALL, "new"])).toEqual([]);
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

describe("rulesToAdd", () => {
  it("leaves out the rules already stored, so a try again keeps none twice", () => {
    expect(rulesToAdd(["Ask first", "Be brief"], ["Be brief "])).toEqual(["Ask first"]);
    expect(rulesToAdd(["Ask first"], ["Ask first"])).toEqual([]);
    expect(rulesToAdd(["Ask first"], [])).toEqual(["Ask first"]);
  });
});

describe("holdsDraft", () => {
  it("is empty with nothing typed or picked", () => {
    expect(holdsDraft(EMPTY)).toBe(false);
    expect(holdsDraft({ ...EMPTY, name: "   ", description: "\n" })).toBe(false);
  });

  it("holds any one thing", () => {
    expect(holdsDraft({ ...EMPTY, name: "Shop" })).toBe(true);
    expect(holdsDraft({ ...EMPTY, image: true })).toBe(true);
    expect(holdsDraft({ ...EMPTY, repos: 1 })).toBe(true);
    expect(holdsDraft({ ...EMPTY, description: "A store" })).toBe(true);
    expect(holdsDraft({ ...EMPTY, rules: 1 })).toBe(true);
    expect(holdsDraft({ ...EMPTY, switched: 1 })).toBe(true);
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
