import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../../../lib/client", () => ({ client: { request: async () => null, on: () => () => {}, onReconnect: () => () => {} } }));

const { discard, leaving, stay, type, useEdit } = await import("./edit");
const get = useEdit.getState;

beforeEach(() => type(null));

it("goes on at once with nothing typed, or typed back to how it was", () => {
  const go = vi.fn();
  expect(leaving(go)).toBe(true);
  type({ of: "general", was: { name: "Trip", description: "" }, now: { name: "Trip", description: "" } });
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
