import { describe, expect, test } from "vitest";
import { compactWindow, contextCap, contextChoices } from "./contextLimits";

describe("the context settings", () => {
  test("read what the daemon reads: a number in range, off for the window, else 200k", () => {
    expect(compactWindow.parse(null)).toBe("200000");
    expect(compactWindow.parse("350000")).toBe("350000");
    expect(compactWindow.parse("off")).toBe("off");
    expect(compactWindow.parse("5")).toBe("100000");
    expect(compactWindow.parse("9000000")).toBe("1000000");
    expect(contextCap.parse("off")).toBe("200000");
    expect(contextCap.parse("garbage")).toBe("200000");
  });

  test("the default is stored as nothing", () => {
    expect(compactWindow.format("200000")).toBeNull();
    expect(contextCap.format("200000")).toBeNull();
    expect(contextCap.format("300000")).toBe("300000");
    expect(compactWindow.format("off")).toBe("off");
  });

  test("the choices keep a value set elsewhere, and only the window offers off", () => {
    expect(contextChoices("200000").map((option) => option.label)).toEqual(
      ["100k", "150k", "200k", "300k", "400k", "600k", "800k", "1M"].map((label) => `${label} tokens`),
    );
    expect(contextChoices("250000").map((option) => option.value)).toContain("250000");
    expect(contextChoices("off", true)[0]).toEqual({ value: "off", label: "Off (Claude decides)" });
    expect(contextChoices<string>("200000").some((option) => option.value === "off")).toBe(false);
  });
});
