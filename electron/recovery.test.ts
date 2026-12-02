import { describe, expect, it } from "vitest";
import { tries, watchedApp } from "./recovery";

describe("tries", () => {
  it("allows `limit` within the window, then none until the oldest leaves it", () => {
    const budget = tries(2, 1000);
    expect(budget.take(0)).toBe(true);
    expect(budget.take(100)).toBe(true);
    expect(budget.take(200)).toBe(false);
    expect(budget.take(999)).toBe(false);
    expect(budget.take(1000)).toBe(true);
  });

  it("starts over when the user asks for another try", () => {
    const budget = tries(1, 1000);
    expect(budget.take(0)).toBe(true);
    expect(budget.take(1)).toBe(false);
    budget.reset();
    expect(budget.take(2)).toBe(true);
  });
});

describe("watchedApp", () => {
  it("opens the bundle the app runs from", () => {
    expect(watchedApp(42, "/Applications/Crew.app/Contents/MacOS/Crew")).toEqual({
      pid: 42,
      relaunch: ["/usr/bin/open", "-n", "/Applications/Crew.app"],
    });
  });

  it("watches nothing outside a bundle", () => {
    expect(watchedApp(42, "/Users/me/crew/node_modules/electron/dist/electron")).toBeUndefined();
  });
});
