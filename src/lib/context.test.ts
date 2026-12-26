import { describe, expect, it } from "vitest";
import { capOf, isCompact, mergedReading, newStartAt, nextReading, readingSaid, tokenCount, usedShare } from "./context";

describe("a new reading over the last", () => {
  const last = { used: 10, window: 200_000, autoCompactAt: 160_000 };

  it("keeps the window it does not say, and where it compacts with it", () => {
    expect(mergedReading(last, { used: 40 })).toEqual({ used: 40, window: 200_000, autoCompactAt: 160_000 });
    expect(mergedReading(last, { used: 40, window: 1_000_000 })).toEqual({ used: 40, window: 1_000_000 });
    expect(mergedReading(undefined, { used: 40 })).toEqual({ used: 40 });
  });

  it("is stale only while the newest says so", () => {
    const compacted = mergedReading(last, { used: 10, stale: true });
    expect(compacted).toEqual({ ...last, stale: true });
    expect(mergedReading(compacted, { used: 4 })).toEqual({ ...last, used: 4 });
  });
});

describe("a reading that takes the last one's place", () => {
  const last = { used: 40_000, window: 1_000_000, autoCompactAt: 800_000 };
  it("keeps nothing of it", () => {
    expect(nextReading(last, { used: 40_000, reset: true })).toEqual({ used: 40_000 });
    expect(nextReading(last, { used: 40_000, window: 200_000, reset: true })).toEqual({ used: 40_000, window: 200_000 });
    expect(nextReading(last, { used: 0, reset: true })).toBeUndefined();
    expect(nextReading(last, { used: 0 })).toEqual({ ...last, used: 0 });
  });
});

describe("a reading in words", () => {
  it("counts in thousands and in millions, and never in a thousand thousands", () => {
    expect([0, 950, 41_400, 999_499, 999_600, 1_000_000, 1_048_576, 1_250_000].map(tokenCount)).toEqual(["0", "950", "41k", "999k", "1M", "1M", "1M", "1.3M"]);
  });

  it("says how much of the window is used", () => {
    expect(readingSaid({ used: 88_000, window: 200_000 })).toBe("Context: 88k of 200k tokens, 44% used");
    expect(readingSaid({ used: 210_000, window: 200_000 })).toBe("Context: 210k of 200k tokens, 100% used");
  });

  it("has no share without a window", () => {
    expect([usedShare({ used: 5 }), usedShare({ used: 5, window: 0 }), usedShare({ used: 0, window: 10 })]).toEqual([null, null, 0]);
  });
});

/** The same cases as crewd's own (bot_episode.rs), which is what really cuts it. */
describe("where a bot's conversation starts anew", () => {
  it("is the least of the setting, the window and where the provider compacts", () => {
    expect(newStartAt(200_000, { used: 0 })).toBe(200_000);
    expect(newStartAt(1_000_000, { used: 0, window: 1_000_000 })).toBe(900_000);
    expect(newStartAt(200_000, { used: 0, window: 128_000 })).toBe(115_200);
    expect(newStartAt(200_000, { used: 0, window: 200_000, autoCompactAt: 167_000 })).toBe(150_300);
    expect(newStartAt(200_000, { used: 0, window: 0, autoCompactAt: 0 })).toBe(200_000);
  });

  it("reads the setting as crewd does", () => {
    expect([null, "", "lots", "150000", "5", "9000000"].map(capOf)).toEqual([200_000, 200_000, 200_000, 150_000, 100_000, 1_000_000]);
  });
});

it("tells the command from words that start like it", () => {
  expect(["/compact", " /compact keep the names", "/compacting", "then /compact"].map(isCompact)).toEqual([true, true, false, false]);
});
