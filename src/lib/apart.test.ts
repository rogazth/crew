import { expect, it } from "vitest";
import { apart } from "./apart";

const tell = (...items: [name: string, machine: string, said: string][]) => apart(items, ([name]) => name, [([, machine]) => machine, ([, , said]) => said]);

it("says what differs, and nothing of those that stand alone", () => {
  expect(tell(["a", "m1", "x"], ["b", "m1", "x"])).toEqual([undefined, undefined]);
  expect(tell(["a", "m1", "x"], ["a", "m2", "y"], ["b", "m1", "z"])).toEqual(["m1", "m2", undefined]);
  expect(tell(["a", "m1", "x"], ["a", "m1", "y"])).toEqual(["x", "y"]);
  // No one fact is enough for three.
  expect(tell(["a", "m1", "x"], ["a", "m1", "y"], ["a", "m2", "x"])).toEqual(["m1, x", "m1, y", "m2, x"]);
  expect(tell(["a", "m1", ""], ["a", "m1", ""])).toEqual([undefined, undefined]);
});
