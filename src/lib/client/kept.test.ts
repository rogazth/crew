import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../types";
import { KeptSessions } from "./kept";

const row = (id: string, workspaceId = "w", name = id) => ({ id, workspaceId, name }) as Session;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function kept() {
  const store = vi.fn<(envId: string, value: string) => void>();
  return { store, it: new KeptSessions(store) };
}

describe("KeptSessions", () => {
  it("writes a burst of changes once, and the next window reads the same rows", () => {
    const { it: held, store } = kept();
    held.put("vps", "w", [row("a")]);
    held.heard("vps", row("b"));
    held.heard("vps", row("a", "w", "renamed"));
    vi.runAllTimers();
    expect(store).toHaveBeenCalledTimes(1);

    const next = kept().it;
    next.load("vps", store.mock.calls[0]![1]);
    expect(next.of("vps", "w").map((session) => session.name)).toEqual(["renamed", "b"]);
  });

  it("writes what was waiting when the window goes, and only that", () => {
    const { it: held, store } = kept();
    held.put("vps", "w", [row("a")]);
    held.flush();
    held.flush();
    vi.runAllTimers();
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("does not take one session for the whole list of a workspace never listed", () => {
    const { it: held, store } = kept();
    held.heard("vps", row("a"));
    vi.runAllTimers();
    expect(held.all("vps")).toEqual([]);
    expect(store).not.toHaveBeenCalled();
  });

  it("lets go of deleted sessions, deleted workspaces and a removed machine", () => {
    const { it: held, store } = kept();
    held.put("vps", "w", [row("a"), row("b")]);
    held.put("vps", "x", [row("c", "x")]);
    held.remove("vps", ["a"]);
    held.forgetWorkspace("x");
    expect(held.all("vps").map((session) => session.id)).toEqual(["b"]);
    held.drop("vps");
    vi.runAllTimers();
    expect(held.all("vps")).toEqual([]);
    expect(store).not.toHaveBeenCalled();
  });

  it("moves the sessions of a joined workspace on every machine, once each, and keeps them so", () => {
    const { it: held, store } = kept();
    held.put("vps", "from", [row("a", "from"), row("b", "from")]);
    held.put("vps", "into", [row("b", "into"), row("c", "into")]);
    held.put("studio", "from", [row("d", "from")]);
    held.join("from", "into");
    expect(held.of("vps", "into").map(({ id, workspaceId }) => [id, workspaceId])).toEqual([
      ["b", "into"],
      ["c", "into"],
      ["a", "into"],
    ]);
    expect(held.of("studio", "into").map((session) => session.id)).toEqual(["d"]);
    vi.runAllTimers();
    const next = kept().it;
    next.load("vps", store.mock.calls.find(([env]) => env === "vps")![1]);
    expect(next.all("vps").every((session) => session.workspaceId === "into")).toBe(true);
  });

  it("starts empty from something unreadable, and keeps what it heard before loading", () => {
    const { it: held } = kept();
    held.load("vps", "{not json");
    held.put("studio", "w", [row("a")]);
    held.load("studio", "{}");
    expect(held.all("vps")).toEqual([]);
    expect(held.of("studio", "w")).toHaveLength(1);
  });
});
