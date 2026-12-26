import { expect, it } from "vitest";
import { cleanStart, modesOf } from "./terminalModes";

const bytes = (text: string) => new TextEncoder().encode(text);

it("starts a text that was cut at its next line or sequence", () => {
  expect(cleanStart(bytes("1;32mgreen\nnext"))).toBe(11);
  expect(cleanStart(bytes("5H\x1b[2J"))).toBe(2);
  expect(cleanStart(bytes("nothing"))).toBe(-1);
});

it("says again what the programs asked of the screen", () => {
  const modes = { applicationCursorKeysMode: true, applicationKeypadMode: false, bracketedPasteMode: true, sendFocusMode: false, showCursor: false, mouseTrackingMode: "drag" };
  const term = { modes, buffer: { active: { type: "alternate" } } } as unknown as Parameters<typeof modesOf>[0];
  expect(modesOf(term, 5)).toBe("\x1b[?1049h\x1b[?1h\x1b[?2004h\x1b[?25l\x1b[?1002h\x1b[?1006h\x1b[>5u");
  const plain = { modes: { ...modes, applicationCursorKeysMode: false, bracketedPasteMode: false, showCursor: true, mouseTrackingMode: "none" }, buffer: { active: { type: "normal" } } } as unknown as typeof term;
  expect(modesOf(plain, 0)).toBe("");
});
