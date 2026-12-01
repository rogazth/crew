import { describe, expect, it } from "vitest";
import { capNote, changesMemoryOf, entryActions, entryBadge } from "./memory";
import type { Rule } from "./protocol";

const learned = (n: number, body = "x"): Rule[] => Array.from({ length: n }, (_, i) => ({ id: `m${i + 1}`, body, origin: "learned" as const }));

describe("memory", () => {
  it("says who wrote an entry: from you, or learned with its day", () => {
    expect(entryBadge({ origin: "user" })).toEqual({ label: "From you", learned: false });
    // An entry from before the memory has no origin, and is the user's.
    expect(entryBadge({})).toEqual({ label: "From you", learned: false });
    const at = new Date(2026, 10, 12, 15).getTime();
    expect(entryBadge({ origin: "learned", createdAt: at }, "en-US")).toEqual({ label: "Learned · Nov 12", learned: true });
    expect(entryBadge({ origin: "learned" })).toEqual({ label: "Learned", learned: true });
    // What the overnight tidy-up wrote says so.
    expect(entryBadge({ origin: "dreaming", createdAt: at }, "en-US")).toEqual({ label: "Learned · Nov 12 · overnight", learned: true });
    expect(entryBadge({ origin: "dreaming" }).label).toBe("Learned · overnight");
  });

  it("edits and removes any entry, and keeps as mine only a learned one", () => {
    expect(entryActions({ origin: "user" })).toEqual({ edit: true, remove: true, keepAsMine: false });
    expect(entryActions({ origin: "learned" }).keepAsMine).toBe(true);
    expect(entryActions({ origin: "dreaming" }).keepAsMine).toBe(true);
  });

  it("shows the cap only from 80%, by whichever is nearer", () => {
    expect(capNote([])).toBeNull();
    expect(capNote(learned(159))).toBeNull();
    expect(capNote(learned(160))).toBe("Learned 160 of 200");
    // The user's entries do not count.
    expect(capNote([...learned(159), { id: "m400", body: "y".repeat(50_000), origin: "user" as const }])).toBeNull();
    // A few long ones are near the characters' cap before the entries'.
    expect(capNote(learned(10, "z".repeat(700)))).toBe("Learned 7,000 of 8,000 characters");
  });

  it("reads again when its bot's row changes, and only then", () => {
    expect(changesMemoryOf("b1", { session: { id: "b1" } })).toBe(true);
    expect(changesMemoryOf("b1", { session: { id: "b2" } })).toBe(false);
    expect(changesMemoryOf("b1", undefined)).toBe(false);
  });
});
