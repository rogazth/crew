import type { Terminal } from "@xterm/xterm";

export type Grid = { cols: number; rows: number };

const MOUSE = { none: "", x10: "\x1b[?9h", vt200: "\x1b[?1000h", drag: "\x1b[?1002h", any: "\x1b[?1003h" };

/**
 * What a program was told the screen to be like: its full screen, the mouse, how the keys come. Written before what its machine still holds of
 * it, for a window that opens again: the part where it said so may be gone by then. Mouse reports are the wide kind, as all ask for today.
 */
export function modesOf({ modes, buffer }: Pick<Terminal, "modes" | "buffer">, kitty: number): string {
  const mouse = MOUSE[modes.mouseTrackingMode];
  return [
    buffer.active.type === "alternate" && "\x1b[?1049h",
    modes.applicationCursorKeysMode && "\x1b[?1h",
    modes.applicationKeypadMode && "\x1b=",
    modes.bracketedPasteMode && "\x1b[?2004h",
    modes.sendFocusMode && "\x1b[?1004h",
    !modes.showCursor && "\x1b[?25l",
    mouse && `${mouse}\x1b[?1006h`,
    kitty > 0 && `\x1b[>${kitty}u`,
  ]
    .filter(Boolean)
    .join("");
}

/** Leaves all that, for another shell to start on the same screen. What was read stays above. */
export const startOver = (full: boolean): string =>
  // A sequence cut in the middle is dropped first.
  `\x18${full ? "\x1b[?1049l" : ""}\x1b[!p\x1b[0m\x1b>\x1b[?1l\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1006l\x1b[?2004l\x1b[?2026l\x1b[?25h\x1b[=0u`;

/** Where a text that was cut anywhere can be read from: its next line or sequence. -1: not in this part. */
export const cleanStart = (bytes: Uint8Array): number => {
  const at = bytes.findIndex((byte) => byte === 0x0a || byte === 0x1b);
  return at >= 0 && bytes[at] === 0x0a ? at + 1 : at;
};
