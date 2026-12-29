import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Deed } from "../lib/browser/deeds";
import { dropHand, followHand, tellHand } from "./browserHands";

vi.mock("./browserPages", () => ({ useLive: { getState: () => ({}) }, liveOf: () => ({ zoom: 1 }) }));

const PAGE = "browser:1";
const types: Deed = { does: "type", what: "Email" };
const reads: Deed = { does: "read", what: null };
const node = () => ({ dataset: {} as DOMStringMap, style: {}, offsetParent: null, textContent: "" }) as unknown as HTMLElement;
let hand: HTMLElement;
let words: HTMLElement;
let stop = () => {};
const draw = () => {
  [hand, words] = [node(), node()];
  stop = followHand(PAGE, hand, words);
};
const inAnInstant = (deed: Deed) => {
  tellHand(PAGE, deed);
  tellHand(PAGE, null);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  stop();
  dropHand(PAGE);
  vi.useRealTimers();
});

it("says what it did, though it reads the page right after", () => {
  draw();
  inAnInstant(reads);
  vi.advanceTimersByTime(10);
  expect(words.textContent).toBe("Reading");
  inAnInstant(types);
  inAnInstant(reads);
  vi.advanceTimersByTime(500);
  expect(words.textContent).toBe("Typing in “Email”");
  vi.advanceTimersByTime(2000);
  expect(hand.dataset.does).toBeUndefined();
  expect(words.textContent).toBe("Typing in “Email”");
});
it("goes on to a reading that lasts", () => {
  draw();
  inAnInstant(reads);
  vi.advanceTimersByTime(10);
  inAnInstant(types);
  tellHand(PAGE, reads);
  vi.advanceTimersByTime(500);
  expect(words.textContent).toBe("Typing in “Email”");
  vi.advanceTimersByTime(500);
  expect(words.textContent).toBe("Reading");
  vi.advanceTimersByTime(5000);
  expect(hand.dataset.does).toBe("read");
});
it("shows what was done before there was anything to draw it, and not what is long over", () => {
  inAnInstant(types);
  inAnInstant(reads);
  draw();
  vi.advanceTimersByTime(10);
  expect(words.textContent).toBe("Typing in “Email”");
  stop();
  vi.advanceTimersByTime(3000);
  draw();
  vi.advanceTimersByTime(10);
  expect(words.textContent).toBe("");
});
