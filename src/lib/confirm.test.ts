import { describe, expect, it } from "vitest";
import { closePrompt, reloadPrompt, settle, unsavedCost } from "./confirm";

describe("settle", () => {
  it("is done when the action resolves to nothing", async () => {
    expect(await settle(Promise.resolve())).toEqual({ kind: "done" });
  });

  it("asks again when the action resolves to another prompt", async () => {
    const next = { title: "Again?" };
    expect(await settle(Promise.resolve(next))).toEqual({ kind: "ask", next });
  });

  it("turns a refusal into the line the prompt shows", async () => {
    expect(await settle(Promise.reject(new Error("/wt/feat has uncommitted changes")))).toEqual({
      kind: "failed",
      error: "/wt/feat has uncommitted changes",
    });
    // Whatever was thrown, not only an Error, has a line to show.
    expect(await settle(Promise.reject("not a git repository"))).toEqual({
      kind: "failed",
      error: "not a git repository",
    });
  });
});

describe("closePrompt", () => {
  it("asks nothing when no file is unsaved, whatever terminals the tabs run", () => {
    expect(closePrompt(1, [])).toBeNull();
    expect(closePrompt(3, [])).toBeNull();
  });

  it("names the one file a close would lose edits of, and offers to discard them", () => {
    expect(closePrompt(1, ["app.ts"])).toEqual({
      title: 'Close "app.ts"?',
      description: "Unsaved changes are lost.",
      action: "Discard",
    });
  });

  it("asks once for a batch, counting the unsaved files", () => {
    expect(closePrompt(3, ["a.ts", "b.md"])).toEqual({
      title: "Close 3 tabs?",
      description: "2 files have unsaved changes, which are lost.",
      action: "Close",
    });
    expect(closePrompt(4, ["a.ts"])?.description).toBe('"a.ts" has unsaved changes, which are lost.');
  });
});

describe("reloadPrompt", () => {
  it("names what runs in the background and that it stops when the session reloads", () => {
    expect(reloadPrompt(["npm run dev", "pytest -x"])).toEqual({
      title: "Reload this session?",
      description: "Running in the background: npm run dev, pytest -x. It stops when the session reloads, and the conversation is kept.",
      action: "Reload",
    });
  });

  it("counts the entries past the fourth instead of listing them", () => {
    expect(reloadPrompt(["a", "b", "c", "d", "e", "f"]).description).toContain("a, b, c, d and 2 more.");
  });
});

describe("unsavedCost", () => {
  it("is empty with nothing unsaved, names one file, and counts several", () => {
    expect(unsavedCost([])).toBe("");
    expect(unsavedCost(["plan.md"])).toBe('"plan.md" has unsaved changes, which are lost.');
    expect(unsavedCost(["a.ts", "b.ts", "c.ts"])).toBe("3 files have unsaved changes, which are lost.");
  });
});
