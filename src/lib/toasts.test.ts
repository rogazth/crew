import { describe, expect, it } from "vitest";
import { BURST_MS, BURST_TOASTS, foldedTitle, folds, reserveToast } from "./toasts";

describe("reserveToast", () => {
  it("draws a few toasts of a burst and folds the rest", () => {
    const recent: number[] = [];
    const drawn = Array.from({ length: 10 }, (_, i) => reserveToast(recent, i * 10));
    expect(drawn.filter(Boolean).length).toBe(BURST_TOASTS);
    expect(drawn.slice(0, BURST_TOASTS).every(Boolean)).toBe(true);
  });

  it("draws toasts again once the window has passed", () => {
    const recent: number[] = [];
    for (let i = 0; i < BURST_TOASTS; i += 1) reserveToast(recent, 0);
    expect(reserveToast(recent, BURST_MS - 1)).toBe(false);
    expect(reserveToast(recent, BURST_MS)).toBe(true);
    expect(recent.length).toBe(1);
  });
});

describe("folds", () => {
  it("folds news of a session that finished, not a notice of the app's own", () => {
    const base = { title: "t", body: "", source: "done" as const, target: null };
    expect(folds({ ...base, target: { workspaceId: "w", sessionId: "s" } })).toBe(true);
    expect(folds(base)).toBe(false);
    expect(folds({ ...base, source: "approval", target: { workspaceId: "w", sessionId: "s" } })).toBe(false);
  });
});

describe("foldedTitle", () => {
  it("says one in the singular", () => {
    expect(foldedTitle(1)).toBe("1 more session finished");
    expect(foldedTitle(12)).toBe("12 more sessions finished");
  });
});
