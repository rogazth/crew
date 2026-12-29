import { describe, expect, it } from "vitest";
import { frameAt, RATE } from "./bloubRate";

describe("frame index and blend weight for film playback", () => {
  it("gives A=0, B=1, w=0 at the start", () => {
    expect(frameAt(0, 10, false)).toEqual({ A: 0, B: 1, w: 0, ended: false });
  });

  it("w is the fractional part between frames", () => {
    const { A, B, w } = frameAt(0.5 / RATE, 10, false);
    expect(A).toBe(0);
    expect(B).toBe(1);
    expect(w).toBeCloseTo(0.5);
  });

  it("w at integer frame boundary is zero", () => {
    const { A, B, w } = frameAt(3 / RATE, 10, false);
    expect(A).toBe(3);
    expect(B).toBe(4);
    expect(w).toBe(0);
  });

  it("loop wrap: B wraps from last back to first for a looping film", () => {
    const { A, B } = frameAt(9 / RATE, 10, false);
    expect(A).toBe(9);
    expect(B).toBe(0);
  });

  it("once case: B clamps to last frame, not past it", () => {
    const { A, B, ended } = frameAt(9 / RATE, 10, true);
    expect(A).toBe(9);
    expect(B).toBe(9);
    expect(ended).toBe(false);
  });

  it("once case: ended is true when time reaches the film length", () => {
    const { ended } = frameAt(10 / RATE, 10, true);
    expect(ended).toBe(true);
  });

  it("once case: not ended before the last frame", () => {
    expect(frameAt(9.9 / RATE, 10, true).ended).toBe(false);
  });
});
