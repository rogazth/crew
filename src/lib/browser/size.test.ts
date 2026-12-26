import { describe, expect, it } from "vitest";
import { draggedTo, presetOf, presetSize, typedSide } from "./size";

describe("a page's size", () => {
  it("is a preset's only when both sides are", () => {
    expect(presetOf(presetSize("tablet"))).toBe("tablet");
    expect(presetOf({ width: 844, height: 390 })).toBeNull();
    expect(presetOf({ width: 390, height: 800 })).toBeNull();
  });

  it("is typed within its limits, and stays as it was when nothing or no number was", () => {
    expect(typedSide("412", 390)).toBe(412);
    expect(typedSide("7", 390)).toBe(200);
    expect(typedSide("99999", 390)).toBe(4000);
    for (const no of ["", "  ", "wide", "4e3", "-500"]) expect(typedSide(no, 390)).toBe(390);
  });

  it("follows the pointer by each edge, whatever it is drawn at", () => {
    const phone = presetSize("phone");
    expect(draggedTo(phone, "right", { x: 30, y: 99 }, 1)).toEqual({ width: 450, height: 844 });
    expect(draggedTo(phone, "bottom", { x: 99, y: -44 }, 1)).toEqual({ width: 390, height: 800 });
    expect(draggedTo(phone, "corner", { x: 30, y: -100 }, 0.5)).toEqual({ width: 510, height: 644 });
    expect(draggedTo(phone, "corner", { x: -900, y: 9000 }, 1)).toEqual({ width: 200, height: 4000 });
  });
});
