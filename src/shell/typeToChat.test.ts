import { expect, it } from "vitest";
import { writes } from "./typeToChat";

const press = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "isComposing", boolean>> & { keyCode?: number; third?: boolean } = {}) => ({
  key,
  keyCode: 0,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...held,
  getModifierState: (name: string) => name === "AltGraph" && held.third === true,
});

it("tells a key that writes from one that does something", () => {
  for (const key of ["a", "Ñ", "7", "/", "@", "日", "😀", "Dead", "Process"]) expect(writes(press(key), false), key).toBe(true);
  for (const key of [" ", "Enter", "Tab", "Escape", "ArrowUp", "PageDown", "Home", "F2", "Shift", "Backspace"]) expect(writes(press(key), false), key).toBe(false);
  expect(writes(press("Unidentified", { keyCode: 229 }), false)).toBe(true);
});

it("leaves the shortcuts alone, but for pasting", () => {
  expect(writes(press("c", { ctrlKey: true }), false)).toBe(false);
  expect(writes(press("v", { ctrlKey: true }), false)).toBe(true);
  expect(writes(press("v", { metaKey: true }), true)).toBe(true);
  expect(writes(press("v", { ctrlKey: true }), true)).toBe(false);
  // On a Mac ⌥ writes signs, and on others AltGr does.
  expect(writes(press("∂", { altKey: true }), true)).toBe(true);
  expect(writes(press("d", { altKey: true }), false)).toBe(false);
  expect(writes(press("@", { ctrlKey: true, altKey: true, third: true }), false)).toBe(true);
});
