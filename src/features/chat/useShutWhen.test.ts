import { expect, it } from "vitest";
import { holdsMove, shutsOnKey } from "./useShutWhen";

it("leaves the wheel to what scrolls inside while it has more than it shows", () => {
  expect(holdsMove({ scrollHeight: 480, clientHeight: 204 })).toBe(true);
});

it("gives the wheel to the chat when what is inside holds all it has, within a pixel of rounding", () => {
  expect(holdsMove({ scrollHeight: 204, clientHeight: 204 })).toBe(false);
  expect(holdsMove({ scrollHeight: 205, clientHeight: 204 })).toBe(false);
  expect(holdsMove({ scrollHeight: 206, clientHeight: 204 })).toBe(true);
});

it("gives it to the chat when the move is not over it at all", () => {
  expect(holdsMove(null)).toBe(false);
});

it("shuts on Escape, and on nothing else, nor when something nearer took it", () => {
  expect(shutsOnKey({ key: "Escape", defaultPrevented: false })).toBe(true);
  expect(shutsOnKey({ key: "Escape", defaultPrevented: true })).toBe(false);
  expect(shutsOnKey({ key: "Enter", defaultPrevented: false })).toBe(false);
});
