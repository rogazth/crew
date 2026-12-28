import type { ITheme } from "@xterm/xterm";
import { DARK, LIGHT } from "../../lib/terminalPalette";
import { isDark } from "../../lib/windowLook";

/** The match shown, from 1, and how many there are. */
export type AtMatch = { at: number; count: number } | null;

/** A pixel, to read what colours over one another come to: the terminal wants each one whole. */
const pixel = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;

/** Reads the window's tokens where `at` is, over the surface it lies on. */
function mixer(at: HTMLElement) {
  const probe = document.createElement("span");
  probe.hidden = true;
  at.append(probe);
  const read = (colour: string) => {
    probe.style.color = colour;
    return getComputedStyle(probe).color;
  };
  let under: Element | null = at;
  const clear = (one: Element) => /^(?:transparent|rgba\(.*, 0\))$/.test(getComputedStyle(one).backgroundColor);
  while (under && clear(under)) under = under.parentElement;
  const ground = under ? getComputedStyle(under).backgroundColor : read("var(--sheet)");
  const over = (colour: string | null, alpha = 1) => {
    pixel.globalAlpha = 1;
    pixel.fillStyle = ground;
    pixel.fillRect(0, 0, 1, 1);
    if (colour) {
      pixel.globalAlpha = alpha;
      pixel.fillStyle = read(colour);
      pixel.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((part) => part!.toString(16).padStart(2, "0")).join("")}`;
  };
  return { over, done: () => probe.remove() };
}

/** The window's colours for a terminal that lies there. */
export function lookOf(at: HTMLElement): { theme: ITheme; match: string; matchNow: string } {
  const { over, done } = mixer(at);
  const ground = over(null);
  const ink = over("var(--t1)");
  const look = {
    theme: {
      ...(isDark() ? DARK : LIGHT),
      background: ground,
      foreground: ink,
      cursor: ink,
      cursorAccent: ground,
      selectionBackground: over("var(--info)", isDark() ? 0.42 : 0.2),
      selectionInactiveBackground: over("var(--t1)", 0.12),
      scrollbarSliderBackground: over("var(--faint)", 0.6),
      scrollbarSliderHoverBackground: over("var(--faint)"),
      scrollbarSliderActiveBackground: over("var(--quiet)"),
    },
    match: over("var(--info)", 0.16),
    matchNow: over("var(--info)", 0.38),
  };
  done();
  return look;
}
