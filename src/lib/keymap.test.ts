import { describe, expect, it } from "vitest";
import { matchChord, type ChordInput } from "./keymap";

const tab = (held: Partial<ChordInput> = {}): ChordInput => ({ key: "Tab", code: "Tab", meta: false, ctrl: false, alt: false, shift: false, ...held });

describe("Ctrl+Tab", () => {
  it.each([
    ["macOS", true],
    ["Linux", false],
  ])("is the Control key on %s", (_, isMac) => {
    expect(matchChord("Ctrl+Tab", tab({ ctrl: true }), isMac)).toBe(true);
    expect(matchChord("Ctrl+Shift+Tab", tab({ ctrl: true, shift: true }), isMac)).toBe(true);
    expect(matchChord("Ctrl+Tab", tab({ ctrl: true, shift: true }), isMac)).toBe(false);
    expect(matchChord("Ctrl+Tab", tab({ meta: true }), isMac)).toBe(false);
    expect(matchChord("Ctrl+Tab", tab(), isMac)).toBe(false);
  });
});
