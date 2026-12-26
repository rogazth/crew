import { describe, expect, it } from "vitest";
import { dotsOf, handOf, numbersOf } from "./drawnPicture";

describe("the picture a name makes", () => {
  it("is the same for the same name, and another for another", () => {
    expect(dotsOf("lisbon trip")).toEqual(dotsOf("lisbon trip"));
    expect(dotsOf("lisbon trip")).not.toEqual(dotsOf("lisbon trips"));
  });

  it("is neither empty nor full, whatever the name", () => {
    for (const name of ["", "a", "crew", "Our wedding", "日本", "🎈", "x".repeat(80)]) {
      const { hue, set } = dotsOf(name);
      const share = set.filter(Boolean).length / set.length;
      expect(share, name).toBeGreaterThan(0.1);
      expect(share, name).toBeLessThan(0.9);
      expect(hue).toBeLessThanOrEqual(360);
    }
  });

  it("comes first of a hand of four, all different, and another deal has none of them", () => {
    for (const name of ["Lisbon trip", "crew", "Taxes 2026", ""]) {
      const first = handOf(name, 0);
      expect(first[0]).toBe(name.toLowerCase());
      expect(first).toHaveLength(4);
      expect(new Set([...first, ...handOf(name, 1)]).size).toBe(8);
    }
  });

  it("draws from numbers that spread", () => {
    const next = numbersOf("crew");
    const all = Array.from({ length: 400 }, next);
    expect(Math.min(...all)).toBeLessThan(0.05);
    expect(Math.max(...all)).toBeGreaterThan(0.95);
  });
});
