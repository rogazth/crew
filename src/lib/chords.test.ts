import { describe, expect, it } from "vitest";
import { capsOf, fixedBy, isAsked, pressedChord } from "./chords";
import { COMMAND_KEYS } from "./commandKeys";
import { sameChord, type ChordInput, type ChordSpec } from "./keymap";

const press = (key: string, code: string, held: Partial<ChordInput> = {}): ChordInput => ({ key, code, meta: false, ctrl: false, alt: false, shift: false, ...held });

describe("what is written on the keys", () => {
  it.each<[ChordSpec, string, string]>([
    ["Mod+K", "⌘ K", "Ctrl K"],
    ["Mod+Shift+T", "⇧ ⌘ T", "Ctrl Shift T"],
    ["Ctrl+Tab", "⌃ ⇥", "Ctrl Tab"],
    [{ key: "b", mod: true, alt: true }, "⌥ ⌘ B", "Ctrl Alt B"],
    [{ key: "+", mod: true }, "⌘ +", "Ctrl +"],
    [{ key: "ArrowUp", ctrl: true }, "⌃ ↑", "Ctrl ↑"],
    ["F8", "F8", "F8"],
  ])("%j", (spec, mac, other) => {
    expect(capsOf(spec, true).join(" ")).toBe(mac);
    expect(capsOf(spec, false).join(" ")).toBe(other);
  });
});

describe("the chord that was pressed", () => {
  it.each<[string, ChordInput, boolean, ChordSpec]>([
    ["a letter", press("k", "KeyK", { meta: true }), true, "Mod+K"],
    ["with Shift", press("P", "KeyP", { ctrl: true, shift: true }), false, "Mod+Shift+P"],
    ["a brace is its bracket", press("}", "BracketRight", { meta: true, shift: true }), true, { key: "]", mod: true, shift: true }],
    ["what Option wrote is the key under it", press("ˆ", "KeyI", { meta: true, alt: true }), true, { key: "i", mod: true, alt: true }],
    ["another alphabet", press("л", "KeyK", { ctrl: true }), false, "Mod+K"],
    ["a function key", press("F8", "F8"), true, "F8"],
  ])("%s", (_, input, isMac, same) => {
    expect(sameChord(pressedChord(input, isMac)!, same, isMac)).toBe(true);
  });

  it("is none when no command could be told by it", () => {
    expect(pressedChord(press("Shift", "ShiftLeft", { shift: true }), true)).toBeNull();
    expect(pressedChord(press("!", "Digit1", { meta: true, shift: true }), true)).toBeNull();
  });

  it("is the app's with ⌘ or Ctrl, or as a function key", () => {
    expect(isAsked(press("k", "KeyK", { alt: true }), true)).toBe(false);
    expect(isAsked(press("k", "KeyK", { meta: true }), true)).toBe(true);
    expect(isAsked(press("k", "KeyK", { meta: true }), false)).toBe(false);
    expect(isAsked(press("F5", "F5"), false)).toBe(true);
  });
});

it("knows whose the fixed ones are, and no command has one", () => {
  expect(fixedBy({ key: "c", meta: true }, true)).toBe("Copy");
  expect(fixedBy({ key: "q", ctrl: true }, false)).toBeNull();
  for (const isMac of [true, false]) for (const keys of Object.values<readonly ChordSpec[]>(COMMAND_KEYS)) for (const one of keys) expect(fixedBy(one, isMac)).toBeNull();
});
