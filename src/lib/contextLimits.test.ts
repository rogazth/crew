import { describe, expect, test } from "vitest";
import { contextCap, contextChoices } from "./contextLimits";

describe("the bot conversation limit", () => {
  test("reads what the daemon reads: a number in range, else 200k", () => {
    expect(contextCap.parse(null)).toBe("200000");
    expect(contextCap.parse("350000")).toBe("350000");
    expect(contextCap.parse("5")).toBe("100000");
    expect(contextCap.parse("9000000")).toBe("1000000");
    expect(contextCap.parse("off")).toBe("200000");
    expect(contextCap.parse("garbage")).toBe("200000");
  });

  test("the default is stored as nothing", () => {
    expect(contextCap.format("200000")).toBeNull();
    expect(contextCap.format("300000")).toBe("300000");
  });

  test("the choices keep a value set elsewhere", () => {
    expect(contextChoices("200000").map((option) => option.label)).toEqual(
      ["100k", "150k", "200k", "300k", "400k", "600k", "800k", "1M"].map((label) => `${label} tokens`),
    );
    expect(contextChoices("250000").map((option) => option.value)).toContain("250000");
  });
});
