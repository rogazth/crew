import { describe, expect, it } from "vitest";
import { changeLine, tidiesOvernight, tidyLine, tidySummary, tidyWhen } from "./dreaming";
import type { DreamChange, DreamPass } from "./protocol";

const add = (id: string, body: string): DreamChange => ({ op: "add", id, body });
const pass = (changes: DreamChange[], status = "ok", at = new Date(2026, 10, 30, 3, 5).getTime()): DreamPass => ({ id: 1, at, status, changes, dropped: 0 });

describe("the overnight tidy-up", () => {
  it("is offered for Claude and Codex bots only", () => {
    expect(["claude", "codex", "opencode", "grok"].map(tidiesOvernight)).toEqual([true, true, false, false]);
  });

  it("summarises a run in the words the chat uses, leaving out what is zero", () => {
    expect(tidySummary([add("m7", "a"), add("m8", "b"), { op: "edit", id: "m2", body: "x", before: "y" }, { op: "remove", id: "m3", body: "z" }])).toBe("2 learned, 1 changed, 1 removed");
    expect(tidySummary([add("m7", "a"), { op: "remove", id: "m3", body: "z" }])).toBe("1 learned, 1 removed");
    expect(tidySummary([])).toBe("");
  });

  it("says when: today, last night, or the day", () => {
    const at = new Date(2026, 10, 30, 3, 5).getTime();
    expect(tidyWhen(at, new Date(2026, 10, 30, 9).getTime())).toBe("today");
    expect(tidyWhen(at, new Date(2026, 11, 1, 9).getTime())).toBe("last night");
    expect(tidyWhen(at, new Date(2026, 11, 4, 9).getTime(), "en-US")).toBe("Nov 30");
  });

  it("heads the card with the last run, and with what the undo did", () => {
    const now = new Date(2026, 11, 1, 9).getTime();
    const ok = pass([add("m7", "a"), { op: "remove", id: "m3", body: "z" }]);
    expect(tidyLine(ok, null, now)).toBe("Tidied last night: 1 learned, 1 removed");
    expect(tidyLine({ ...ok, status: "undone" }, null, now)).toBe("Undone");
    expect(tidyLine({ ...ok, status: "undone" }, { restored: 1, kept: 0 }, now)).toBe("Undone");
    expect(tidyLine({ ...ok, status: "undone" }, { restored: 0, kept: 1 }, now)).toBe("Undone, except 1 entry you changed since");
    expect(tidyLine({ ...ok, status: "undone" }, { restored: 0, kept: 3 }, now)).toBe("Undone, except 3 entries you changed since");
  });

  it("lists an edit with what it replaced", () => {
    expect(changeLine({ op: "edit", id: "m2", body: "The staging deploy needs the VPN.", before: "The deploy needs the VPN." })).toEqual({
      verb: "Changed",
      text: "The staging deploy needs the VPN.",
      before: "The deploy needs the VPN.",
    });
    expect(changeLine(add("m7", "x"))).toEqual({ verb: "Learned", text: "x", before: null });
    expect(changeLine({ op: "remove", id: "m3", body: "y" }).verb).toBe("Removed");
  });
});
