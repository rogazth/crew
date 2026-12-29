import { expect, it } from "vitest";
import { clickScale, give, lowered, moveBy, pinch, pulled, WHOLE, within, zoomTo } from "./zoom";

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

const [size, stage] = [{ width: 390, height: 260 }, { width: 390, height: 800 }];

it("keeps what two fingers took between them, as they go", () => {
  const next = pinch(WHOLE, { x: 40, y: 10 }, { x: 60, y: -20 }, 2, 1);
  expect(next).toEqual({ scale: 2, x: -20, y: -40 });
  // Past whole, and too close, it follows less.
  expect(pinch(WHOLE, WHOLE, WHOLE, 0.25, 1).scale).toBe(0.5);
  const near = pinch(WHOLE, WHOLE, WHOLE, 80, 1).scale;
  expect(near > 8 && near < 20).toBe(true);
});

it("is left with no gap at the edges it covers, and in the middle of those it does not", () => {
  expect(within({ scale: 2, x: 500, y: 90 }, size, stage)).toEqual({ scale: 2, x: 195, y: 0 });
  expect(within({ scale: 0.8, x: 9, y: 9 }, size, stage)).toEqual(WHOLE);
  const past = pulled({ scale: 2, x: 295, y: 0 }, size, stage);
  expect(past.x > 195 && past.x < 295).toBe(true);
  expect(pulled({ scale: 2, x: 100, y: 0 }, size, stage).x).toBe(100);
});

it("gives less the further it is pulled", () => {
  expect(give(0, 390)).toBe(0);
  expect(give(-100, 390)).toBe(-give(100, 390));
  expect(give(200, 390) < 2 * give(100, 390) && give(9999, 390) < 390).toBe(true);
});

it("stays under the finger that lowers it, and the ground goes", () => {
  const [from, by] = [{ x: 50, y: -80 }, { x: 20, y: 160 }];
  const { view, there } = lowered(from, by, stage);
  expect(view.scale).toBeCloseTo(0.88);
  expect(from.x * view.scale + view.x).toBeCloseTo(from.x + by.x);
  expect(from.y * view.scale + view.y).toBeCloseTo(from.y + by.y);
  expect(there).toBeCloseTo(0.68);
  expect(lowered(from, { x: 0, y: -200 }, stage)).toMatchObject({ view: { scale: 1 }, there: 1 });
});
