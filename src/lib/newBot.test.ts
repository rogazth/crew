import { expect, it } from "vitest";
import { areAlike, BLOUB_SET, bloubOf } from "./bloubSet";
import { dealFace, isTaken } from "./newBot";

it("gives a new bot a face that nobody takes for that of a bot there is", () => {
  const had = Array.from({ length: 12 }, (_, at) => bloubOf(`bot ${at}`));
  for (let deal = 0; deal < 300; deal += 1) {
    const face = dealFace(had);
    expect(had.some((one) => areAlike(face, one))).toBe(false);
  }
});

it("gives one also when every face is had", () => {
  expect(dealFace(BLOUB_SET)).toBeDefined();
});

it("knows a name that is taken, however it is written", () => {
  expect(isTaken("  mail  helper ", ["Mail Helper"])).toBe(true);
  expect(isTaken("Mail", ["Mail Helper"])).toBe(false);
  expect(isTaken(" ", ["", "Mail"])).toBe(false);
});
