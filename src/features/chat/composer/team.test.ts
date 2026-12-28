import { describe, expect, it } from "vitest";
import type { Session } from "../../../lib/types";
import { doingOf, teamOf, wordsOf, type At } from "./team";

const child = (id: string, status: string, more: Partial<Session> = {}) => ({ id, status, kind: "child", parentId: "chat", createdAt: 1, ...more }) as Session;
const team = (...rows: Session[]) => teamOf(Object.fromEntries(rows.map((row) => [row.id, row])), "chat");
const said = (...at: At[]) => wordsOf(at).map(({ text }) => text).join(" ");

describe("who works for a chat", () => {
  it("puts who needs the person first, then who stopped, then the others as they were started", () => {
    expect(team(child("late", "working", { createdAt: 3 }), child("early", "working"), child("failed", "error"), child("asks", "needs-input", { createdAt: 9 }))).toEqual(["asks", "failed", "early", "late"]);
  });
  it("leaves out who finished, and who works for another chat", () => {
    expect(team(child("done", "idle"), child("other", "working", { parentId: "another" }))).toEqual([]);
  });
});

describe("what is said of them", () => {
  it.each<[At[], string]>([
    [["working"], "1 agent working"],
    [["working", "working"], "2 agents working"],
    [["asks", "working", "working"], "2 working, 1 needs you"],
    [["asks", "asks"], "2 need you"],
    [["asks", "stopped", "working"], "1 working, 1 stopped, 1 needs you"],
  ])("%j is %s", (at, words) => expect(said(...at)).toBe(words));

  it("gives each word a key of its own", () => {
    const keys = wordsOf(["asks", "stopped", "working"]).map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("what one is doing", () => {
  const at = (step?: object) => doingOf({ startedAt: 1, ...(step && { step: step as never }) });
  it("is its step, as its chat says it", () => {
    expect(at({ role: "tool", text: "Bash", tool: { callId: "1", name: "Bash", title: "Bash", status: "pending", detail: { kind: "command", command: "npm test" } } })).toBe("Running the tests");
  });
  it("is Working while no step is known", () => {
    expect([doingOf(undefined), doingOf(null), at()]).toEqual(["Working", "Working", "Working"]);
  });
  it("says it writes when its words are not sent", () => expect(at({ role: "assistant", text: "", at: 1 })).toBe("Writing"));
});
