import { expect, it, vi } from "vitest";
import type { Sides, Strip, Tab } from "./tabs";

vi.mock("./tabs", () => ({}));
const { openIn, swapTab } = await import("./tabSwap");

const tab = (sessionId: string): Tab => ({ key: `session:${sessionId}`, kind: "session", sessionId });
const strip = (active: string, ids: string[], trail: string[] = []): Strip => ({ tabs: ids.map(tab), active: `session:${active}`, trail: trail.map((id) => `session:${id}`) });

it("puts another session's tab in the same place, open if it was, with the way back to it", () => {
  const sides: Sides = { middle: strip("b", ["a", "b", "c"], ["a"]), right: strip("d", ["d"]) };
  expect(swapTab(sides, "session:b", tab("x"))).toEqual({ ...sides, middle: strip("x", ["a", "x", "c"], ["a"]) });
  expect(swapTab(sides, "session:a", tab("x")).middle).toEqual(strip("b", ["x", "b", "c"], ["x"]));
  expect([...openIn({ w: swapTab(sides, "session:d", tab("x")) })]).toEqual(["a", "b", "c", "x"]);
});

it("puts it in the way back to a closed one too", () => {
  const sides: Sides = { middle: strip("a", ["a"]), right: strip("d", ["d"]), reopen: [{ tab: tab("b"), side: "middle", at: 1 }] };
  expect(swapTab(sides, "session:b", tab("x"))).toEqual({ ...sides, reopen: [{ tab: tab("x"), side: "middle", at: 1 }] });
});
