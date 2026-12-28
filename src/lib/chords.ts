import { matchChord, sameChord, type ChordInput, type ChordSpec } from "./keymap";

type Held = Pick<ChordInput, "meta" | "ctrl" | "alt" | "shift">;

const NAMES = new Map([
  ["arrowup", "↑"],
  ["arrowdown", "↓"],
  ["arrowleft", "←"],
  ["arrowright", "→"],
  [" ", "Space"],
  ["pageup", "Page Up"],
  ["pagedown", "Page Down"],
]);
const MAC_NAMES = new Map([
  ["enter", "↩"],
  ["tab", "⇥"],
  ["backspace", "⌫"],
  ["delete", "⌦"],
  ["escape", "⎋"],
]);

/** The keys that are held, in the order each system writes them. */
export function heldCaps({ meta, ctrl, alt, shift }: Held, isMac: boolean): string[] {
  const caps: [boolean, string][] = isMac
    ? [[ctrl, "⌃"], [alt, "⌥"], [shift, "⇧"], [meta, "⌘"]]
    : [[meta, "Super"], [ctrl, "Ctrl"], [alt, "Alt"], [shift, "Shift"]];
  return caps.flatMap(([held, cap]) => (held ? [cap] : []));
}

/** What is written on each key of a chord. */
export function capsOf(spec: ChordSpec, isMac: boolean): string[] {
  const parts = typeof spec === "string" ? spec.split("+") : [];
  const { key, mod, ctrl, alt, shift, meta } = typeof spec === "string" ? { key: parts.at(-1)!, mod: parts.includes("Mod"), ctrl: parts.includes("Ctrl"), alt: parts.includes("Alt"), shift: parts.includes("Shift"), meta: false } : spec;
  const held = { meta: Boolean(meta || (mod && isMac)), ctrl: Boolean(ctrl || (mod && !isMac)), alt: Boolean(alt), shift: Boolean(shift) };
  const name = key.toLowerCase();
  return [...heldCaps(held, isMac), (isMac && MAC_NAMES.get(name)) || NAMES.get(name) || (key.length === 1 ? key.toUpperCase() : key)];
}

/** What a US board writes on a key that another character came out of. */
const UNDER = new Map([
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Minus", "-"],
  ["Equal", "="],
  ["Comma", ","],
  ["Period", "."],
  ["Slash", "/"],
  ["Backslash", "\\"],
  ["Semicolon", ";"],
  ["Quote", "'"],
  ["Backquote", "`"],
]);
const BRACES = new Map([
  ["{", "["],
  ["}", "]"],
]);

/** The chord that was pressed, as a command would have it. Null: no command could be told by it. */
export function pressedChord(input: ChordInput, isMac: boolean): ChordSpec | null {
  const { key, code, meta, ctrl, alt, shift } = input;
  const under = /^(?:Key|Digit)(\w)$/.exec(code)?.[1] ?? UNDER.get(code);
  for (const one of [BRACES.get(key) ?? key, under]) {
    if (!one) continue;
    const spec = { key: one.length === 1 ? one.toLowerCase() : one, ...(meta && { meta }), ...(ctrl && { ctrl }), ...(alt && { alt }), ...(shift && { shift }) };
    if (matchChord(spec, input, isMac)) return spec;
  }
  return null;
}

/** The app hears no others: ⌥ alone writes, and off a Mac the other key is the system's. */
export const isAsked = ({ key, meta, ctrl }: ChordInput, isMac: boolean) => ctrl || (isMac && meta) || /^F\d+$/.test(key);

/** Those of the text and of the Mac's own menu, which nothing can take. */
const FIXED: readonly [string, ChordSpec, "mac"?][] = [
  ["Copy", "Mod+C"],
  ["Paste", "Mod+V"],
  ["Cut", "Mod+X"],
  ["Select all", "Mod+A"],
  ["Undo", "Mod+Z"],
  ["Redo", "Mod+Shift+Z"],
  ["Quit", "Mod+Q", "mac"],
  ["Hide", "Mod+H", "mac"],
  ["Hide others", "Mod+Alt+H", "mac"],
  ["Minimize", "Mod+M", "mac"],
];
export const fixedBy = (spec: ChordSpec, isMac: boolean): string | null => FIXED.find(([, keys, only]) => (!only || isMac) && sameChord(keys, spec, isMac))?.[0] ?? null;
