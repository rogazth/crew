import { describe, expect, it } from "vitest";
import type { Session } from "../../../lib/types";
import { doingOf, shownOf, teamOf, wordsOf, type At } from "./team";

const child = (id: string, status: string, more: Partial<Session> = {}) => ({ id, status, kind: "child", parentId: "chat", createdAt: 1, ...more }) as Session;
const team = (...rows: Session[]) => teamOf(Object.fromEntries(rows.map((row) => [row.id, row])), "chat");
const said = (...at: At[]) => wordsOf(at).map(({ text }) => text).join(" ");

describe("who works for a chat", () => {
  it("goes as they were started, who waits too, and last who stopped", () => {
    expect(team(child("late", "working", { createdAt: 3 }), child("early", "working"), child("failed", "error"), child("waits", "needs-input", { createdAt: 2 }))).toEqual(["early", "waits", "late", "failed"]);
  });
  it("leaves out who finished, and who works for another chat", () => {
    expect(team(child("done", "idle"), child("other", "working", { parentId: "another" }))).toEqual([]);
  });
});

describe("who has a card", () => {
  // The id of each starts with the letter of its provider.
  const shown = (...ids: string[]) => shownOf(ids, (id) => id[0]!);

  it.each<[string, string]>([
    ["c1", "c1"],
    ["c1 c2 c3 c4", "c1 c2 c3"],
    ["c1 c2 c3 c4 g1", "c1 c2 g1"],
    ["c1 c2 c3 c4 c5 c6 g1 x1", "c1 g1 x1"],
    ["g1 c1 g2 c2", "g1 c1 g2"],
    ["c1 c2 g1 x1 o1", "c1 g1 x1 o1"],
  ])("of %s, %s", (team, cards) => expect(shown(...team.split(" ")).join(" ")).toBe(cards));
});

describe("what is said of them", () => {
  it.each<[At[], string]>([
    [["working"], "1 agent working"],
    [["working", "working"], "2 agents working"],
    [["waiting", "working", "working"], "2 working, 1 waiting"],
    [["waiting", "waiting"], "2 agents waiting"],
    [["working", "stopped"], "1 agent working"],
    [["stopped"], "1 agent"],
    [["stopped", "stopped"], "2 agents"],
    [["waiting", "stopped", "working"], "1 working, 1 waiting"],
  ])("%j is %s", (at, words) => expect(said(...at)).toBe(words));

  it("gives each word a key of its own", () => {
    const keys = wordsOf(["waiting", "stopped", "working"]).map(({ key }) => key);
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
