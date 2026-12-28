import { describe, expect, it } from "vitest";
import { bytesSaid, joinSamples, memoryPoints, nearest, spanOf, stretches, topOf, usedSaid, type MachineSample } from "./machineUse";

const sample = (at: number, cpuPercent = 10): MachineSample => ({ at, cpuPercent, memUsed: 1, memTotal: 4 });
const GB = 1024 ** 3;

describe("the readings of a machine", () => {
  it("are joined once each, and the oldest go", () => {
    const held = [sample(1), sample(2)];
    expect(joinSamples(held, [sample(2), sample(3)]).map(({ at }) => at)).toEqual([1, 2, 3]);
    expect(joinSamples(held, [sample(2)])).toBe(held);
    expect(joinSamples(Array.from({ length: 240 }, (_, at) => sample(at)), [sample(500)])).toHaveLength(240);
  });

  it("are not joined over what is not known", () => {
    const points = memoryPoints([sample(0), sample(30_000), sample(300_000)]);
    expect(stretches(points).map(({ length }) => length)).toEqual([2, 1]);
  });

  it("of a machine that says no memory are none", () => expect(memoryPoints([{ ...sample(0), memTotal: 0 }])).toEqual([]));

  it("take all the room when they are few, and one alone is at the end", () => {
    expect(spanOf([970_000, 1_000_000].map((at) => ({ at, share: 0 })))).toEqual({ from: 970_000, to: 1_000_000 });
    expect(spanOf([{ at: 1_000_000, share: 0 }])).toEqual({ from: 400_000, to: 1_000_000 });
  });

  it("are drawn as high as they need", () => {
    const top = (...shares: number[]) => topOf(shares.map((share, at) => ({ at, share })));
    expect([top(), top(0.05, 0.18), top(0.1, 0.2), top(0.47), top(0.3, 0.99)]).toEqual([0.2, 0.2, 0.5, 1, 1]);
  });

  it("are found by the nearest", () => {
    const points = [0, 30, 60].map((at) => ({ at, share: 0 }));
    expect([-5, 14, 16, 99].map((at) => nearest(points, at))).toEqual([0, 0, 1, 2]);
  });
});

describe("an amount in bytes", () => {
  it("is said short", () => {
    expect([0, 512 * 1024, 6.34 * GB, 512 * GB, 1023.9 * GB, 1843 * GB].map(bytesSaid)).toEqual(["0 B", "512 KB", "6.3 GB", "512 GB", "1 TB", "1.8 TB"]);
  });
  it("says its unit once when it is the same", () => {
    expect(usedSaid(6.3 * GB, 14.8 * GB)).toBe("6.3 of 14.8 GB");
    expect(usedSaid(0.5 * GB, 14.8 * GB)).toBe("512 MB of 14.8 GB");
  });
});
