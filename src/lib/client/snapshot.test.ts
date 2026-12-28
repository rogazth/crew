import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowSnapshot } from "../protocol";
import { Snapshot } from "./snapshot";

const ALL = {
  workspaces: [{ id: "w" }],
  sessions: { w: [{ id: "s1" }, { id: "s2" }] },
  processes: { w: [] },
  settings: [],
} as unknown as WindowSnapshot;

describe("Snapshot", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const made = (ask = vi.fn(() => Promise.resolve(ALL))) => ({ ask, snapshot: new Snapshot(ask) });

  it("answers every read of what it has from one call", async () => {
    const { ask, snapshot } = made();
    const reads = [
      snapshot.answer("workspace_list", {}),
      snapshot.answer("session_list", { workspaceId: "w" }),
      snapshot.answer("session_get", { id: "s2" }),
      snapshot.answer("process_list", { workspaceId: "w" }),
      snapshot.answer("settings_list", {}),
    ];
    expect(await Promise.all(reads)).toEqual([{ value: ALL.workspaces }, { value: ALL.sessions.w }, { value: { id: "s2" } }, { value: [] }, { value: [] }]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("leaves to the daemon what it does not have, and what it has no part of", async () => {
    const { ask, snapshot } = made();
    expect(snapshot.answer("transcript_tail", { sessionId: "s1" })).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    expect(await snapshot.answer("session_get", { id: "other" })).toBeNull();
    expect(await snapshot.answer("session_list", { workspaceId: "other" })).toBeNull();
  });

  it("asks the daemon again for what an event made old, and only that", async () => {
    const { snapshot } = made();
    const before = snapshot.answer("session_list", { workspaceId: "w" });
    snapshot.heard("session-updated");
    expect(snapshot.answer("session_list", { workspaceId: "w" })).toBeNull();
    expect(await before).not.toBeNull();
    expect(await snapshot.answer("process_list", { workspaceId: "w" })).not.toBeNull();
  });

  it("is over once the window changes something, but not for a call that only reads", async () => {
    const { snapshot } = made();
    await snapshot.answer("workspace_list", {});
    snapshot.answer("state_get", { key: "k" });
    expect(await snapshot.answer("workspace_list", {})).not.toBeNull();
    snapshot.answer("session_mark_read", { sessionId: "s1" });
    expect(snapshot.answer("workspace_list", {})).toBeNull();
  });

  it("does not last", async () => {
    const { snapshot } = made();
    await snapshot.answer("workspace_list", {});
    vi.advanceTimersByTime(5_000);
    expect(snapshot.answer("workspace_list", {})).toBeNull();
  });

  it("sends its reads to the daemon when it could not be had", async () => {
    const { snapshot } = made(vi.fn(() => Promise.reject(new Error("no"))));
    expect(await snapshot.answer("workspace_list", {})).toBeNull();
  });
});
