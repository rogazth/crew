import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../../../lib/client", () => ({ client: { request: async () => null, on: () => () => {}, onReconnect: () => () => {} } }));

const { discard, goBack, leaving, stay, type, useEdit } = await import("./edit");
const { goInSettings, openOver, useSettings } = await import("../../../state/settings");
const get = useEdit.getState;

beforeEach(() => type(null));

it("goes on at once with nothing typed, or typed back to how it was", () => {
  const go = vi.fn();
  expect(leaving(go)).toBe(true);
  type({ of: "name", was: "Trip", now: "Trip " });
  expect(leaving(go)).toBe(true);
  // As crewd keeps it, a rule is the same with other spaces.
  type({ of: "rule", id: "w1", was: "Commits in English", now: " Commits  in English\n" });
  expect(leaving(go)).toBe(true);
  expect(go).toHaveBeenCalledTimes(3);
  expect(get()).toEqual({ typed: null, asking: null });
});

it("asks before it lets go of what is typed, and goes where it was going once it may", () => {
  const go = vi.fn();
  const typed = { of: "rule", id: null, was: "", now: "Ask first" } as const;
  type(typed);
  expect(leaving(go)).toBe(false);
  stay();
  expect(get()).toEqual({ typed, asking: null });
  expect(go).not.toHaveBeenCalled();
  leaving(go);
  discard();
  expect(go).toHaveBeenCalledOnce();
  expect(get()).toEqual({ typed: null, asking: null });
});

it("goes one step out with what is typed, and asks beside it when it is left from further in", () => {
  vi.stubGlobal("document", { activeElement: null });
  const typed = { of: "description", was: "", now: "A trip in May" } as const;
  openOver("workspace", { section: "context", inside: "repository" });
  type(typed);
  goBack();
  expect(useSettings.getState()).toMatchObject({ open: true, inside: null });
  expect(get()).toEqual({ typed, asking: null });
  goInSettings("repository");
  expect(leaving(vi.fn())).toBe(false);
  expect(useSettings.getState()).toMatchObject({ open: true, inside: null });
  expect(get().asking).not.toBeNull();
  vi.unstubAllGlobals();
});
