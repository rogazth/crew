import { describe, expect, it } from "vitest";
import { closePrompt, reloadPrompt, settle, unsavedCost, workspaceCost } from "./confirm";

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

describe("workspaceCost", () => {
  it("promises the folder only when there is one", () => {
    expect(workspaceCost(0, [])).toBe("Its bots and sessions are deleted from Crew.");
    expect(workspaceCost(1, [])).toContain("Its folder stays where it is");
    expect(workspaceCost(2, [])).toContain("on every machine. Its folders stay on disk");
  });

  it("says what a machine that is off does later", () => {
    expect(workspaceCost(2, ["Studio"])).toContain("Studio is off, so what it has goes when it's back on.");
    expect(workspaceCost(3, ["Studio", "Attic"])).toContain("2 machines are off");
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
