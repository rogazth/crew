import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gesture, GESTURES, isFresh, useGestures, type Happening } from "./botGestures";

const now = (id = "a") => useGestures.getState()[id]?.gesture;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});

describe("what a bot's face does once", () => {
  it("is what each thing that happens has", () => {
    const table = Object.fromEntries(Object.entries(GESTURES).map(([happening, { gesture }]) => [happening, gesture]));
    expect(table).toEqual({ asks: "startles", refused: "shakes", failed: "shakes", finished: "hops", finishedLong: "laughs", woke: "stretches", told: "nods", answered: "nods", handed: "glances", opened: "winks", made: "peeks" });
  });

  it("shows of several that it needs the person, then that it failed, then that it ended, then the rest", () => {
    const order: Happening[] = ["asks", "failed", "finished", "told"];
    for (const [at, high] of order.entries())
      for (const low of order.slice(at + 1)) {
        gesture("a", high);
        gesture("a", low);
        expect(now()).toBe(GESTURES[high].gesture);
        vi.runAllTimers();
        gesture("a", low);
        gesture("a", high);
        expect(now()).toBe(GESTURES[high].gesture);
        vi.runAllTimers();
      }
  });

  it("gives way to what happens once it was seen, though it matters less", () => {
    gesture("a", "refused");
    vi.advanceTimersByTime(1200);
    gesture("a", "finished");
    expect(now()).toBe("hops");
  });

  it("is over after a while, and nothing of it is left to repeat", () => {
    gesture("a", "finished");
    vi.advanceTimersByTime(5000);
    expect(now()).toBeUndefined();
  });

  it("goes on as it is when the same happens again at once, and each bot has its own", () => {
    gesture("a", "handed");
    const first = useGestures.getState().a;
    gesture("a", "handed");
    gesture("b", "told");
    expect(useGestures.getState().a).toBe(first);
    expect(now("b")).toBe("nods");
  });

  it("is not for a face that came later", () => {
    gesture("a", "finished");
    expect(isFresh(useGestures.getState().a)).toBe(true);
    vi.advanceTimersByTime(600);
    expect(isFresh(useGestures.getState().a)).toBe(false);
  });
});
