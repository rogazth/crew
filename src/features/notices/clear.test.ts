import { expect, test } from "vitest";
import { clearLine, mayPart, type Card, type Stack } from "./clear";

/** The chat of a window of 800, its composer at 700. */
const view = { top: 60, bottom: 700 };
const own: Stack = { left: 500, right: 824, at: 692, down: false, height: 84 };
const card = (top: number, bottom: number, right = 700): Card => ({ left: 280, right, top, bottom, view });

test("they stand where they do with no card, or with one beside them", () => {
  expect(clearLine(own, [])).toBe(692);
  expect(clearLine(own, [card(500, 684, 500)])).toBe(692);
  expect(clearLine(own, [card(100, 600)])).toBe(692);
});

test("one in their way has them over it, and so do all there are", () => {
  expect(clearLine(own, [card(500, 684)])).toBe(492);
  expect(clearLine(own, [card(300, 480), card(500, 684)])).toBe(292);
  // There is room for them between these.
  expect(clearLine(own, [card(100, 390), card(500, 684)])).toBe(492);
});

test("with no room over them they lie on the chat's foot, and on no answer", () => {
  expect(clearLine(own, [card(140, 684)])).toBe(784);
  expect(clearLine(own, [card(60, 700)])).toBe(784);
});

test("on a phone they hang under the head, and go to the foot when a card is there", () => {
  const phone: Stack = { left: 8, right: 382, at: 70, down: true, height: 84 };
  expect(clearLine(phone, [card(300, 684)])).toBe(70);
  expect(clearLine(phone, [card(120, 684)])).toBe(700);
});

test("they stand apart where that covers no card", () => {
  const cards = [card(300, 480), card(500, 684)];
  expect(mayPart(own, 292, 3, cards)).toBe(true);
  expect(mayPart(own, 692, 1, [card(100, 600)])).toBe(true);
  expect(mayPart(own, 692, 3, [card(100, 600)])).toBe(false);
  expect(mayPart(own, 784, 2, [card(60, 700)])).toBe(false);
});
