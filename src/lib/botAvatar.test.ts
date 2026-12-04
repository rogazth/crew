import { describe, expect, it } from "vitest";
import { BOT_AVATARS, avatarRender, inkOf, oklch } from "./botAvatar";

describe("avatarRender", () => {
  it("drops the square behind figures and rounds the styles that are a square", () => {
    expect(avatarRender("voxel-bot").backgroundColor).toEqual(["#00000000"]);
    expect(avatarRender("moods").backgroundColor).toEqual(["#00000000"]);
    for (const id of ["pixelbot"] as const) {
      expect(avatarRender(id).borderRadius).toBeGreaterThan(0);
    }
  });

  it("crops in on the styles that leave a margin around the face", () => {
    for (const id of ["gaze", "pixelbot", "voxel-bot", "moods"] as const) {
      expect(avatarRender(id).scale).toBeGreaterThan(1);
    }
  });

  it("has an answer for every style", () => {
    for (const { id } of BOT_AVATARS) expect(avatarRender(id)).toBeDefined();
  });
});

describe("a bot's ink", () => {
  it("reads a hex color as OKLCH", () => {
    const [l, c] = oklch("#ffffff");
    expect(l).toBeCloseTo(1, 3);
    expect(c).toBeCloseTo(0, 3);
    const [, , h] = oklch("#ff0000");
    expect(h).toBeCloseTo(29.2, 0);
  });

  it("keeps the face's hue at a lightness that reads on the bubble in both themes", () => {
    expect(inkOf("#fdba74")).toMatch(/^light-dark\(oklch\(0\.43 0\.\d{3} 6\d\.\d\), oklch\(0\.8 0\.\d{3} 6\d\.\d\)\)$/);
    // A pale pastel and a deep one land at the same lightness: only the hue is the bot's.
    expect(inkOf("#d8b1fb").startsWith("light-dark(oklch(0.43 ")).toBe(true);
    expect(inkOf("#1e1b4b").startsWith("light-dark(oklch(0.43 ")).toBe(true);
  });
});
