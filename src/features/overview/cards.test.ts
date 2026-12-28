import { expect, it, vi } from "vitest";
import type { Cards } from "./cards";

vi.mock("../../lib/client", () => ({ client: { on: () => () => {}, request: async () => null } }));
const { shownAfter } = await import("./cards");

const NONE: Cards = { waiting: [], away: [], files: [], coming: [], usage: [] };

it("keeps rows in their places, and puts what is new after them", () => {
  const held = { ...NONE, waiting: ["a", "b"] };
  expect(shownAfter(held, { ...NONE, waiting: ["c", "b", "a"] }, false).waiting).toEqual(["a", "b", "c"]);
  expect(shownAfter(held, { ...NONE, waiting: ["b"] }, false).waiting).toEqual(["b"]);
  expect(shownAfter(held, { ...NONE, waiting: ["a", "b"] }, false)).toBe(held);
});

it("takes nothing away and brings no card while they are used", () => {
  const held = { ...NONE, waiting: ["a", "b"], files: ["f"] };
  const now = { ...NONE, waiting: ["b", "c"], away: ["d"], files: ["g"] };
  expect(shownAfter(held, now, true)).toEqual({ ...NONE, waiting: ["a", "b", "c"], files: ["f"] });
  expect(shownAfter(held, now, false)).toEqual({ ...NONE, waiting: ["b", "c"], away: ["d"], files: ["g"] });
});
