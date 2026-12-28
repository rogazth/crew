import { expect, it } from "vitest";
import { dealAgain, dealHand, isTaken } from "./newBot";

it("deals other faces around the chosen one", () => {
  const { face, hand } = dealHand();
  expect(face).toBe(hand[0]);
  const next = dealAgain(hand, hand[2]!);
  expect(next).toHaveLength(hand.length);
  expect(next[2]).toBe(hand[2]);
  expect(next.filter((seed) => hand.includes(seed))).toEqual([hand[2]]);
});

it("knows a name that is taken, however it is written", () => {
  expect(isTaken("  mail  helper ", ["Mail Helper"])).toBe(true);
  expect(isTaken("Mail", ["Mail Helper"])).toBe(false);
  expect(isTaken(" ", ["", "Mail"])).toBe(false);
});
