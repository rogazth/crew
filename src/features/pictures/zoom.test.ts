import { expect, it } from "vitest";
import { clickScale, moveBy, WHOLE, zoomTo } from "./zoom";

it("leaves what is under the pointer where it is", () => {
  const at = { x: 120, y: -40 };
  const near = zoomTo(WHOLE, 2, at, 1);
  const nearer = zoomTo(near, 5, at, 1);
  // The point of the picture under the pointer, from its middle.
  const under = (view: typeof WHOLE) => ({ x: (at.x - view.x) / view.scale, y: (at.y - view.y) / view.scale });
  for (const view of [near, nearer]) {
    expect(under(view).x).toBeCloseTo(120);
    expect(under(view).y).toBeCloseTo(-40);
  }
});

it("is whole at the least, and as close as its own pixels ask at the most", () => {
  expect(zoomTo({ scale: 2, x: 50, y: 9 }, 0.5, { x: 9, y: 9 }, 1)).toEqual(WHOLE);
  expect(zoomTo(WHOLE, 100, { x: 0, y: 0 }, 1).scale).toBe(8);
  expect(zoomTo(WHOLE, 100, { x: 0, y: 0 }, 12).scale).toBe(48);
  expect([clickScale(1), clickScale(3)]).toEqual([2.5, 3]);
});

it("is never moved out of sight", () => {
  expect(moveBy({ scale: 2, x: 0, y: 0 }, { x: 9999, y: -30 }, { width: 100, height: 80 })).toEqual({ scale: 2, x: 100, y: -30 });
});
