import { expect, it } from "vitest";
import { DARK, LEAST_CONTRAST, LIGHT } from "./terminalPalette";

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [high, low] = [light(a), light(b)].toSorted((one, other) => other - one);
  return (high! + 0.05) / (low! + 0.05);
};

// The sheet, and the card under the right side's page (styles/tokens.css).
it.each([
  ["light", LIGHT, ["#ffffff"], ["white", "brightWhite"]],
  ["dark", DARK, ["#141416", "#1b1b1e"], ["black"]],
] as const)("reads in %s", (_, palette, grounds, behind) => {
  for (const [name, colour] of Object.entries(palette)) {
    if ((behind as readonly string[]).includes(name)) continue;
    for (const ground of grounds) expect(contrast(colour, ground), `${name} on ${ground}`).toBeGreaterThanOrEqual(LEAST_CONTRAST);
  }
});
