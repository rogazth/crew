import { afterEach, expect, it, vi } from "vitest";
import { areAlike, bloubOf } from "./bloubSet";
import { dealAgain, dealHand, isTaken } from "./newBot";

/** The same draws on every run (mulberry32), and enough deals to meet the unlucky ones. */
const DEALS = Array.from({ length: 300 }, (_, seed) => seed);
function drawFrom(seed: number) {
  let state = seed;
  vi.spyOn(Math, "random").mockImplementation(() => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  });
}
afterEach(() => vi.restoreAllMocks());

it("deals other faces around the chosen one", () => {
  for (const seed of DEALS) {
    drawFrom(seed);
    const hand = dealHand([]);
    const next = dealAgain(hand, hand[2]!, []);
    expect(next).toHaveLength(hand.length);
    expect(next[2]).toBe(hand[2]);
    expect(next.filter((face) => hand.some((seen) => areAlike(face, seen)))).toEqual([hand[2]]);
  }
});

it("deals faces that nobody takes for one another, nor for a bot there is", () => {
  const had = Array.from({ length: 12 }, (_, at) => bloubOf(`bot ${at}`));
  for (const seed of DEALS) {
    drawFrom(seed);
    const looks = dealHand(had);
    expect(new Set(looks.map((look) => look.shape)).size).toBe(looks.length);
    expect(new Set(looks.map((look) => look.body)).size).toBe(looks.length);
    expect(looks.some((look) => had.some((one) => areAlike(look, one)))).toBe(false);
  }
});

it("knows a name that is taken, however it is written", () => {
  expect(isTaken("  mail  helper ", ["Mail Helper"])).toBe(true);
  expect(isTaken("Mail", ["Mail Helper"])).toBe(false);
  expect(isTaken(" ", ["", "Mail"])).toBe(false);
});
