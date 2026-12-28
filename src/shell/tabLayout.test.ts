import { describe, expect, it } from "vitest";
import { FADE, GAP, heldWithout, INSET, placeAt, share, showing, starts, total, type Size } from "./tabLayout";

const tab = (whole: number, least = Math.min(whole, 80)): Omit<Size, "needs"> => ({ whole, least });

describe("share", () => {
  it("gives every tab its whole name while they fit", () => {
    expect(share([tab(100), tab(200)], 400)).toEqual([100, 200]);
  });

  it("takes from the longest names first", () => {
    const widths = share([tab(90), tab(300), tab(200)], 400);
    expect(widths[0]).toBe(90);
    expect(widths[1]).toBe(widths[2]);
    expect(total(widths)).toBeLessThanOrEqual(400);
  });

  it("stops at the least of each, though they no longer fit", () => {
    expect(share([tab(150), tab(60), tab(150)], 100)).toEqual([80, 60, 80]);
    expect(share([], 300)).toEqual([]);
  });
});

describe("showing", () => {
  const view = { scroll: 200, most: 1000, width: 400 };

  it("stays when the tab already shows clear of the fades", () => {
    expect(showing(view, { left: 200 + FADE, width: 100 })).toBe(200);
    expect(showing(view, { left: 600 - FADE - 100, width: 100 })).toBe(200);
  });

  it("goes only as far as the tab needs, either way", () => {
    expect(showing(view, { left: 700, width: 100 })).toBe(800 + FADE - 400);
    expect(showing(view, { left: 150, width: 100 })).toBe(150 - FADE);
  });

  it("goes no further than the strip does", () => {
    expect(showing(view, { left: 10, width: 100 })).toBe(0);
    expect(showing(view, { left: 1300, width: 98 })).toBe(1000);
  });

  it("shows a tab's start when there is no room for all of it", () => {
    expect(showing({ scroll: 0, most: 1000, width: 100 }, { left: 300, width: 90 })).toBe(300 - FADE);
  });
});

describe("placeAt", () => {
  it("is the place whose start is nearest", () => {
    const widths = [100, 100, 200];
    expect(starts(widths)).toEqual([INSET, INSET + 100 + GAP, INSET + 200 + 2 * GAP, INSET + 400 + 3 * GAP]);
    expect(placeAt(widths, -500)).toBe(0);
    expect(placeAt(widths, 45)).toBe(0);
    expect(placeAt(widths, 60)).toBe(1);
    expect(placeAt(widths, 9999)).toBe(3);
    expect(placeAt([], 80)).toBe(0);
  });
});

describe("heldWithout", () => {
  const tabs = ["a", "b", "c"].map((key) => ({ key }));

  it("gives the tab after the closed one its width, so its X is where that one's was, and leaves the rest", () => {
    expect(heldWithout(tabs, [100, 60, 200], "a")).toEqual({ keys: "b\nc", widths: { b: 100, c: 200 }, tail: 60 + GAP });
  });

  it("adds up the room given up by one close after another", () => {
    const first = heldWithout(tabs, [100, 60, 200], "a");
    const second = heldWithout(tabs.slice(1), [100, 200], "b", first.tail);
    expect(second).toEqual({ keys: "c", widths: { c: 100 }, tail: 60 + 200 + 2 * GAP });
    expect(heldWithout(tabs, [100, 60, 200], "c").widths).toEqual({ a: 100, b: 60 });
  });
});
