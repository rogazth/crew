import { expect, it } from "vitest";
import { NONE, pick, type Picked } from "./picked";

const KEYS = [..."abcdef"];
const said = ({ on, from }: Picked) => `${[...on].sort().join("")} from ${from}`;
const after = (...presses: [string, { toggle?: boolean; range?: boolean }][]) => said(presses.reduce((held, [key, how]) => pick(KEYS, held, key, how), NONE));

it("joins one and lets it go again", () => {
  expect(after(["b", { toggle: true }], ["d", { toggle: true }])).toBe("bd from d");
  expect(after(["b", { toggle: true }], ["d", { toggle: true }], ["b", { toggle: true }])).toBe("d from b");
});

it("takes a stretch either way, and another from the same one", () => {
  expect(after(["b", { toggle: true }], ["d", { range: true }])).toBe("bcd from b");
  expect(after(["d", { toggle: true }], ["f", { range: true }], ["b", { range: true }])).toBe("bcd from d");
  expect(after(["c", { range: true }])).toBe("c from c");
});

it("adds a stretch to what there was", () => {
  expect(after(["a", { toggle: true }], ["d", { toggle: true }], ["f", { toggle: true, range: true }])).toBe("adef from d");
});

it("starts over from one that is no longer listed", () => {
  expect(said(pick(KEYS, { on: new Set(["z"]), from: "z" }, "c", { range: true }))).toBe("c from c");
});
