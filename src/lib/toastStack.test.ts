import { describe, expect, it } from "vitest";
import { makeRoom, type Held } from "./toastStack";

const entry = (id: string, source: Held["source"]): Held => ({ id, source });

describe("makeRoom", () => {
  it("closes the oldest finished toasts first", () => {
    const held = [entry("a", "done"), entry("b", "approval"), entry("c", "done"), entry("d", "done")];
    expect(makeRoom(held, 3, "d")).toEqual(["a"]);
    expect(held.map((h) => h.id)).toEqual(["b", "c", "d"]);
  });

  it("keeps all five approvals open when three finished sessions come after them", () => {
    const held: Held[] = [];
    const closed: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      held.push(entry(`approval-${i}`, "approval"));
      closed.push(...makeRoom(held, 5, `approval-${i}`));
    }
    for (let i = 0; i < 3; i += 1) {
      held.push(entry(`done-${i}`, "done"));
      closed.push(...makeRoom(held, 5, `done-${i}`));
    }
    expect(closed.some((id) => id.startsWith("approval"))).toBe(false);
    expect(held.filter((h) => h.source === "approval").length).toBe(5);
  });

  it("never closes questions or errors, nor the toast just made", () => {
    const held = [entry("q", "needs-input"), entry("e", "error"), entry("n", "done")];
    expect(makeRoom(held, 1, "n")).toEqual([]);
    expect(held.length).toBe(3);
  });
});
