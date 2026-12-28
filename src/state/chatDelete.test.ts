import { describe, expect, it, vi } from "vitest";
import type { Session } from "../lib/types";

vi.mock("./newSessions", () => ({ forgo: vi.fn() }));
const { goesWith, subagentsOf } = await import("./chatDelete");

const row = (id: string, over: Partial<Session> = {}) => ({ id, kind: "child", parentId: null, status: "idle", ...over }) as Session;
const rowsOf = (...rows: Session[]) => Object.fromEntries(rows.map((one) => [one.id, one]));

describe("what goes with a chat", () => {
  it("is its subagents and theirs, but no session it started for the person", () => {
    const rows = rowsOf(row("chat", { kind: "terminal" }), row("a", { parentId: "chat" }), row("b", { parentId: "a" }), row("mine", { parentId: "chat", launchedBy: "chat" }), row("other", { parentId: "else" }));
    expect(subagentsOf(rows, "chat")).toEqual(["a", "b"]);
  });

  it("is said in a line, and nothing when nothing is lost", () => {
    const chat = (status: Session["status"]) => row("chat", { kind: "terminal", status });
    const [a, b] = [row("a", { parentId: "chat" }), row("b", { parentId: "chat" })];
    expect(goesWith(rowsOf(chat("idle")), "chat")).toBeUndefined();
    expect(goesWith(rowsOf(chat("working")), "chat")).toBe("It is still working.");
    expect(goesWith(rowsOf(chat("done"), a), "chat")).toBe("Its subagent goes too.");
    expect(goesWith(rowsOf(chat("needs-input"), a, b), "chat")).toBe("It is still working, and its 2 subagents go too.");
  });
});
