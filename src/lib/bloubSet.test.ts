import { describe, expect, it } from "vitest";
import { BLOUB_SET, bloubOf } from "./bloubSet";

describe("a Bloub bot's face", () => {
  it("is the same for the same seed, in this version and the ones to come", () => {
    const seeds = ["206959b4-a429-47e3-b304-01e861a6d809", "1ce30f46-f12a-47d7-9e7f-3ff8df8f86e8", "d01f2a96-c646-45c8-bdb6-308ec41d253b", "38da9818"];
    expect(seeds.map((seed) => `${bloubOf(seed).body} ${bloubOf(seed).eyes} ${bloubOf(seed).coat} ${bloubOf(seed).shape}, ${bloubOf(seed).look}`)).toMatchInlineSnapshot(`
      [
        "#5fdcae #000000 flat octopus, natural",
        "#3f4fd6 #ffffff flat diamond, smile",
        "#cf5bee #ffffff flat pentagon, curious",
        "#2f7bff #ffffff plush squircle, smile",
      ]
    `);
    for (const seed of seeds) expect(bloubOf(seed)).toBe(bloubOf(seed));
  });

  it("has none twice", () => {
    expect(new Set(BLOUB_SET.map(({ shape, body, coat, look }) => `${shape} ${body} ${coat} ${look}`)).size).toBe(BLOUB_SET.length);
    // Nor a shape twice in one colour: at 22 px the coat alone does not tell two bots apart.
    expect(new Set(BLOUB_SET.map(({ shape, body }) => `${shape} ${body}`)).size).toBe(14 * 6);
  });

  it("deals all of them about as often", () => {
    const dealt = new Map<unknown, number>();
    for (let at = 0; at < 33_600; at += 1) dealt.set(bloubOf(`seed ${at}`), (dealt.get(bloubOf(`seed ${at}`)) ?? 0) + 1);
    expect(dealt.size).toBe(BLOUB_SET.length);
    expect(Math.max(...dealt.values())).toBeLessThan(160);
  });
});
