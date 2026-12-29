import { describe, expect, test } from "vitest";
import { intervals, iosOf, releaseOf } from "./paceRead";

describe("the gaps", () => {
  test("are the middle, the 95th and the worst", () => {
    const gaps = Float64Array.from([80, 8, 16, 40, 16, 16]);
    expect(intervals(gaps, 6)).toEqual({ mid: 16, p95: 80, worst: 80, at: 0 });
  });

  test("say how far in the worst began, the first of two as long", () => {
    expect(intervals(Float64Array.from([16, 16, 40, 16, 40]), 5)?.at).toBe(32);
  });

  test("of one gap are that gap", () => {
    expect(intervals(Float64Array.from([16.7]), 1)).toEqual({ mid: 16.7, p95: 16.7, worst: 16.7, at: 0 });
  });

  test("of none are nothing", () => {
    expect(intervals(new Float64Array(4), 0)).toBeNull();
  });

  test("read only as many as were written", () => {
    const gaps = Float64Array.from([10, 30, 0, 0]);
    expect(intervals(gaps, 2)).toEqual({ mid: 10, p95: 30, worst: 30, at: 10 });
  });
});

describe("what a page may say of itself", () => {
  test("is the iOS it runs on, and nothing else of the agent string", () => {
    expect(iosOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5_1 like Mac OS X) AppleWebKit/605.1.15")).toEqual([18, 5, 1]);
    expect(iosOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)")).toEqual([18, 5]);
    expect(iosOf("Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)")).toEqual([17, 4]);
    expect(iosOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBeNull();
    expect(iosOf("a chat called OS notes")).toBeNull();
  });

  test("is the page's own release, and no other word", () => {
    expect(releaseOf("20261229-153045")).toBe("20261229-153045");
    expect(releaseOf("20261229-153045-notes")).toBeNull();
    expect(releaseOf("Design")).toBeNull();
    expect(releaseOf(1)).toBeNull();
    expect(releaseOf(null)).toBeNull();
  });
});
