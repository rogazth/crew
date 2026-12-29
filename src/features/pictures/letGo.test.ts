import { expect, it } from "vitest";
import { letGo, type Drag } from "./letGo";

const stage = { width: 390, height: 800 };
const still = { x: 0, y: 0 };
const aside = (x: number, speed = 0, more: Partial<Drag> = {}) => letGo({ way: "aside", by: { x, y: 0 }, from: 0, speed: { x: speed, y: 0 }, stage, before: true, after: true, ...more });
const down = (y: number, speed = 0) => letGo({ way: "down", by: { x: 30, y }, from: 0, speed: { x: 0, y: speed }, stage, before: true, after: true });

it("goes to the one beside it when it was dragged far enough", () => {
  expect([aside(-200), aside(200), aside(-100), aside(100)]).toEqual(["next", "before", "back", "back"]);
});

it("goes with a short quick drag, and back when it is thrown back", () => {
  expect([aside(-40, -1), aside(40, 1), aside(-40, -0.5), aside(-40, -0.3)]).toEqual(["next", "before", "next", "back"]);
  expect([aside(-200, 0.6), aside(-60, 3), aside(60, -3)]).toEqual(["back", "back", "back"]);
});

it("has nowhere to go from the last one, nor before the first", () => {
  expect([aside(-300, -2, { after: false }), aside(300, 2, { before: false })]).toEqual(["back", "back"]);
});

it("closes when it was dragged down, far or fast, and not up or on its way back", () => {
  expect([down(200), down(40, 0.8), down(60), down(-300, -2), down(200, -1), down(-5, 2)]).toEqual(["close", "close", "back", "back", "back", "back"]);
  expect(letGo({ way: "down", by: { x: 300, y: 20 }, from: 0, speed: still, stage, before: true, after: true })).toBe("back");
});

it("goes one further with each quick drag, before the last one is in its place", () => {
  expect([aside(200, -2, { from: 250 }), aside(-200, 2, { from: -250 }), aside(200, -2, { from: 250, after: false })]).toEqual(["next", "before", "back"]);
  // Taken on its way and let go still, it goes on to its place.
  expect(aside(120, 0, { from: 130 })).toBe("back");
});
