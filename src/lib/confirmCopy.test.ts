import { describe, expect, it } from "vitest";
import { confirmCopy, iconLine, settledLine } from "./confirmCopy";
import type { BlockConfirm } from "./protocol";

const card = (over: Partial<BlockConfirm>): BlockConfirm => ({ id: "c", kind: "description", action: "set", state: "pending", ...over });

describe("a confirmation card's copy", () => {
  it("names each button for what it does", () => {
    expect(confirmCopy(card({}))).toEqual({ title: "Wants to change its description", keep: "Keep as is", make: "Change" });
    expect(confirmCopy(card({ kind: "memory", action: "add" }))).toEqual({ title: "Wants to remember this", keep: "Don't save", make: "Save" });
    expect(confirmCopy(card({ kind: "memory", action: "edit" })).make).toBe("Change");
    expect(confirmCopy(card({ kind: "memory", action: "remove" }))).toEqual({ title: "Wants to forget this", keep: "Keep", make: "Forget" });
  });

  it("says on a workspace card that it is for the whole workspace", () => {
    expect(confirmCopy(card({ kind: "workspaceRules", action: "add" }))).toEqual({
      title: "Wants to save a rule for the whole workspace",
      keep: "Don't save",
      make: "Save",
    });
    expect(confirmCopy(card({ kind: "workspaceRules", action: "edit" })).title).toBe("Wants to change a workspace rule");
    expect(confirmCopy(card({ kind: "workspaceRules", action: "remove" }))).toEqual({ title: "Wants to remove a workspace rule", keep: "Keep", make: "Remove" });
    expect(confirmCopy(card({ kind: "workspaceDescription" })).title).toBe("Wants to change the workspace's description");
    const lines = (over: Partial<BlockConfirm>) => settledLine(card(over));
    expect(lines({ kind: "workspaceRules", action: "add", body: "Never push.", state: "applied" })).toBe("Saved for the whole workspace: Never push.");
    expect(lines({ kind: "workspaceRules", action: "add", body: "Never push.", state: "declined" })).toBe("Not saved: Never push.");
    expect(lines({ kind: "workspaceRules", action: "edit", body: "Never push.", state: "applied" })).toBe("Workspace rule changed: Never push.");
    expect(lines({ kind: "workspaceRules", action: "remove", before: "Old", state: "applied" })).toBe("Removed from the workspace rules: Old");
    expect(lines({ kind: "workspaceRules", action: "remove", state: "declined" })).toBe("Kept in the workspace rules");
    expect(lines({ kind: "workspaceDescription", body: "A shop.", state: "applied" })).toBe("Workspace description changed: A shop.");
    expect(lines({ kind: "workspaceDescription", state: "declined" })).toBe("Kept as is");
  });

  it("says what the proposed icon is, never the mark it is checked against", () => {
    const icon = (over: Partial<BlockConfirm>) => card({ kind: "workspaceIcon", before: "auto:9f", ...over });
    expect(confirmCopy(icon({}))).toEqual({ title: "Wants to change the workspace's icon", keep: "Keep as is", make: "Change" });
    expect(iconLine(icon({ action: "repo", body: "repos/site/logo.svg", image: "/data/a.svg" }))).toBe("repos/site/logo.svg");
    expect(iconLine(icon({ action: "initials" }))).toBe("Its initials, with no image");
    expect(iconLine(icon({ action: "auto" }))).toBe("Its initials, as no image was found");
    expect(settledLine(icon({ action: "upload", image: "/data/a.svg", state: "applied" }))).toBe("Workspace icon changed");
    expect(settledLine(icon({ action: "initials", state: "applied" }))).toBe("Workspace icon back to its initials");
    expect(settledLine(icon({ state: "declined" }))).toBe("Kept as is");
  });

  it("says in the user's words how each ended, never 'the user'", () => {
    const lines = (over: Partial<BlockConfirm>) => settledLine(card(over));
    expect(lines({ state: "applied" })).toBe("Description changed");
    expect(lines({ state: "declined" })).toBe("Kept as is");
    expect(lines({ state: "stale" })).toBe("Not applied: it changed before you answered");
    expect(lines({ state: "replaced" })).toBe("Replaced by a newer request");
    expect(lines({ kind: "memory", action: "add", body: "Spike is yours.", state: "applied" })).toBe("Saved to memory: Spike is yours.");
    expect(lines({ kind: "memory", action: "add", body: "Spike is yours.", state: "declined" })).toBe("Not saved: Spike is yours.");
    expect(lines({ kind: "memory", action: "remove", before: "Old entry", state: "applied" })).toBe("Forgotten: Old entry");
  });
});
