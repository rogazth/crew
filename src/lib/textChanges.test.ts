import { describe, expect, it } from "vitest";
import { lineChanges, type LineChange } from "./textChanges";

const apply = (a: readonly string[], changes: readonly LineChange[]) => {
  const lines = [...a];
  for (const { from, to, lines: put } of changes.toReversed()) lines.splice(from, to - from, ...put);
  return lines;
};
const of = (text: string) => text.split("");

describe("lineChanges", () => {
  it("says only what changed, each in its place", () => {
    expect(lineChanges(of("abc"), of("abc"))).toEqual([]);
    expect(lineChanges(of("abcdefg"), of("aXcdefYg"))).toEqual([
      { from: 1, to: 2, lines: ["X"] },
      { from: 6, to: 6, lines: ["Y"] },
    ]);
    expect(lineChanges(of("abcd"), of("ad"))).toEqual([{ from: 1, to: 3, lines: [] }]);
  });
  it("always gets from one to the other", () => {
    let seed = 7;
    const random = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
    for (let round = 0; round < 400; round += 1) {
      const text = () => Array.from({ length: random(14) }, () => "abcd"[random(4)]!);
      const [a, b] = [text(), text()];
      expect(apply(a, lineChanges(a, b)), `${a.join("")} ${b.join("")}`).toEqual(b);
    }
  });
  it("gives up on two that have nothing alike, and is still right", () => {
    const [a, b] = [Array.from({ length: 3000 }, (_, at) => `a${at}`), Array.from({ length: 3000 }, (_, at) => `b${at}`)];
    const changes = lineChanges(["same", ...a, "end"], ["same", ...b, "end"]);
    expect(changes).toHaveLength(1);
    expect(apply(["same", ...a, "end"], changes)).toEqual(["same", ...b, "end"]);
  });
});
