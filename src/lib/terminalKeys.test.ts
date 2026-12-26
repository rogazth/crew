import { describe, expect, it } from "vitest";
import { meaningOf, type Layout } from "./terminalKeys";

const press = (key: string, code: string, held = "", isMac = true, more: { kitty?: boolean; layout?: Layout } = {}) =>
  meaningOf(
    { type: "keydown", key, code, metaKey: held.includes("⌘"), ctrlKey: held.includes("⌃"), altKey: held.includes("⌥"), shiftKey: held.includes("⇧") },
    { isMac, kitty: more.kitty ?? false, layout: more.layout ?? null },
  );
const typed = (text: string) => ({ does: "type", text });

describe("⌘ on a Mac", () => {
  it("copies and never interrupts, and leaves the window its own", () => {
    expect(press("c", "KeyC", "⌘")).toEqual({ does: "window" });
    expect(press("t", "KeyT", "⌘⇧")).toEqual({ does: "window" });
    expect(press("c", "KeyC", "⌃")).toEqual({ does: "program" });
  });
  it("clears, finds and edits the line", () => {
    expect(press("k", "KeyK", "⌘")).toEqual({ does: "clear" });
    expect(press("f", "KeyF", "⌘")).toEqual({ does: "find" });
    expect(press("Backspace", "Backspace", "⌘")).toEqual(typed("\x15"));
  });
});

describe("⌥ on a Mac", () => {
  it("is Meta on a US keyboard, but for the accents", () => {
    expect(press("∫", "KeyB", "⌥")).toEqual(typed("\x1bb"));
    expect(press("≥", "Period", "⌥")).toEqual(typed("\x1b."));
    expect(press("˘", "Period", "⌥⇧")).toEqual(typed("\x1b>"));
    expect(press("Dead", "KeyN", "⌥")).toEqual({ does: "program" });
    expect(press("∆", "KeyJ", "⌥⇧")).toEqual(typed("\x1bJ"));
  });
  it("types on a Spanish one what it has no other key for", () => {
    for (const [key, code] of [["@", "Digit2"], ["#", "Digit3"], ["[", "BracketLeft"], ["{", "Quote"], ["\\", "Backquote"], ["|", "Digit1"], ["~", "Semicolon"], ["€", "KeyE"]] as const)
      expect(press(key, code, "⌥")).toEqual({ does: "program" });
    expect(press("ƒ", "KeyF", "⌥")).toEqual(typed("\x1bf"));
  });
  it("takes the letter from the keyboard there is", () => {
    expect(press("ı", "KeyN", "⌥", true, { layout: new Map([["KeyN", "b"]]) })).toEqual(typed("\x1bb"));
  });
  it("writes the letters of a language, on the key of each", () => {
    for (const [key, code] of [["ą", "KeyA"], ["Ą", "KeyA"], ["ł", "KeyL"], ["ź", "KeyX"], ["ó", "KeyO"], ["ș", "KeyS"], ["ā", "KeyA"]] as const) expect([key, press(key, code, key === "Ą" ? "⌥⇧" : "⌥")]).toEqual([key, { does: "program" }]);
    // What other keyboards have there is not what anyone writes: Meta on a US and on a Spanish one.
    for (const [key, code, letter] of [["å", "KeyA", "a"], ["ç", "KeyC", "c"], ["ß", "KeyS", "s"], ["ß", "KeyB", "b"], ["ø", "KeyO", "o"], ["œ", "KeyQ", "q"], ["µ", "KeyM", "m"]] as const) expect(press(key, code, "⌥")).toEqual(typed(`\x1b${letter}`));
    expect(press("Ó", "KeyH", "⌥⇧")).toEqual(typed("\x1bH"));
  });
  it("types a plain space", () => expect(press("\u00a0", "Space", "⌥")).toEqual(typed(" ")));
});

describe("Control elsewhere", () => {
  it("is the shell's", () => {
    for (const key of ["b", "c", "k", "t", "w"]) expect(press(key, `Key${key.toUpperCase()}`, "⌃", false)).toEqual({ does: "program" });
    expect(press("_", "Minus", "⌃⇧", false)).toEqual({ does: "program" });
  });
  it("is the window's with Shift, but for what is about the terminal", () => {
    expect(press("T", "KeyT", "⌃⇧", false)).toEqual({ does: "window" });
    expect(press("C", "KeyC", "⌃⇧", false)).toEqual({ does: "copy" });
    expect(press("2", "Digit2", "⌃", false)).toEqual({ does: "window" });
  });
});

it("goes to the next tab, and out of the terminal, on any", () => {
  expect(press("Tab", "Tab", "⌃")).toEqual({ does: "window" });
  expect(press("F6", "F6", "⌃", false)).toEqual({ does: "leave" });
  expect(press("F6", "F6")).toEqual({ does: "program" });
});

it("writes a line more, unless the program reads the keys itself", () => {
  expect(press("Enter", "Enter", "⇧")).toEqual(typed("\x1b\r"));
  expect(press("Enter", "Enter", "⇧", true, { kitty: true })).toEqual({ does: "program" });
});
