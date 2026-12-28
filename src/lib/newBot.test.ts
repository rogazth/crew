import { expect, it } from "vitest";
import { areAlike, bloubOf } from "./bloubSet";
import { dealAgain, dealHand, isTaken } from "./newBot";

it("deals other faces around the chosen one", () => {
  const hand = dealHand([]);
  const next = dealAgain(hand, hand[2]!, []);
  expect(next).toHaveLength(hand.length);
  expect(next[2]).toBe(hand[2]);
  expect(next.filter((face) => hand.includes(face))).toEqual([hand[2]]);
});

it("deals faces that nobody takes for one another, nor for a bot there is", () => {
  const had = Array.from({ length: 12 }, (_, at) => bloubOf(`bot ${at}`));
  const looks = dealHand(had);
  expect(new Set(looks.map((look) => look.shape)).size).toBe(looks.length);
  expect(new Set(looks.map((look) => look.body)).size).toBe(looks.length);
  expect(looks.some((look) => had.some((one) => areAlike(look, one)))).toBe(false);
});

it("knows a name that is taken, however it is written", () => {
  expect(isTaken("  mail  helper ", ["Mail Helper"])).toBe(true);
  expect(isTaken("Mail", ["Mail Helper"])).toBe(false);
  expect(isTaken(" ", ["", "Mail"])).toBe(false);
});
