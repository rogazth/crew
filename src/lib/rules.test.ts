import { describe, expect, it } from "vitest";
import type { Rule } from "./protocol";
import { newRuleRow, ruleChanges, ruleRows } from "./rules";

const saved: Rule[] = [
  { id: "m1", body: "Never push to master", origin: "user", createdAt: 1_792_000_000_000 },
  { id: "m4", body: "Run the tests before pushing", origin: "learned", createdAt: 1_792_000_000_000 },
];

describe("rules", () => {
  it("sends nothing when nothing changed", () => {
    expect(ruleChanges(saved, ruleRows(saved))).toBeNull();
    // A blank row the user added and left empty is no rule.
    expect(ruleChanges(saved, [...ruleRows(saved), newRuleRow()])).toBeNull();
  });

  it("edits, removes and adds by id", () => {
    const rows = ruleRows(saved);
    rows[0] = { ...rows[0]!, text: "  Never push\n to main " };
    const added = { ...newRuleRow(), text: "Ask before deleting a branch" };
    expect(ruleChanges(saved, [rows[0]!, added])).toEqual({
      add: ["Ask before deleting a branch"],
      edit: [{ id: "m1", body: "Never push to main" }],
      remove: ["m4"],
    });
  });

  it("keeps who wrote each entry and when, and a new row is the user's", () => {
    const rows = ruleRows(saved);
    expect(rows.map((row) => [row.id, row.origin, row.createdAt])).toEqual([
      ["m1", "user", 1_792_000_000_000],
      ["m4", "learned", 1_792_000_000_000],
    ]);
    expect(newRuleRow().origin).toBeUndefined();
    // Editing a learned entry sends an edit; its origin is not the window's to change.
    rows[1] = { ...rows[1]!, text: "Run the tests first" };
    expect(ruleChanges(saved, rows)).toEqual({ add: [], edit: [{ id: "m4", body: "Run the tests first" }], remove: [] });
  });

  it("removes a rule the user emptied", () => {
    const rows = ruleRows(saved).map((row) => (row.id === "m4" ? { ...row, text: "   " } : row));
    expect(ruleChanges(saved, rows)).toEqual({ add: [], edit: [], remove: ["m4"] });
  });
});
