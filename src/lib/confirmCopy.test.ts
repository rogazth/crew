import { describe, expect, it } from "vitest";
import { confirmCopy, settledLine } from "./confirmCopy";
import type { BlockConfirm } from "./protocol";

const card = (over: Partial<BlockConfirm>): BlockConfirm => ({ id: "c", kind: "description", action: "set", state: "pending", ...over });

describe("a confirmation card's copy", () => {
  it("names each button for what it does", () => {
    expect(confirmCopy(card({}))).toEqual({ title: "Wants to change its description", keep: "Keep as is", make: "Change" });
    expect(confirmCopy(card({ kind: "memory", action: "add" }))).toEqual({ title: "Wants to remember this", keep: "Don't save", make: "Save" });
    expect(confirmCopy(card({ kind: "memory", action: "edit" })).make).toBe("Change");
    expect(confirmCopy(card({ kind: "memory", action: "remove" }))).toEqual({ title: "Wants to forget this", keep: "Keep", make: "Forget" });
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
