import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyUpdated, editQueue, editRegistry, inOrder, withListed, type SessionEdit } from "./sessionList";
import type { Session } from "./types";

const row = (id: string, fields: Partial<Session> = {}) => ({ id, name: id, status: "idle", ...fields }) as Session;

describe("applyUpdated", () => {
  it("takes the description a bot rewrote and keeps the window's status", () => {
    const held = row("a", { status: "working", description: "old" });
    expect(applyUpdated(held, row("a", { status: "idle", description: "new" }))).toMatchObject({
      status: "working",
      description: "new",
    });
  });

  it("takes the provider a new session switched to", () => {
    const held = row("a", { provider: "claude", name: "claude" });
    expect(applyUpdated(held, row("a", { provider: "codex", name: "codex" }))).toMatchObject({ provider: "codex", name: "codex" });
  });

  it("takes how far a child got and what the user read of it", () => {
    const lastEvent = { kind: "failed" as const, at: 5, cursor: 7 };
    const updated = applyUpdated(row("a", { cursor: 3, userSeen: 3 }), row("a", { cursor: 7, userSeen: 3, lastEvent }));
    expect(updated).toMatchObject({ cursor: 7, userSeen: 3, lastEvent });
  });

  it("takes when it wakes by itself, and that it no longer does", () => {
    const limited = applyUpdated(row("a"), row("a", { limitUntil: 9, wakesAt: null }));
    expect(limited).toMatchObject({ limitUntil: 9, wakesAt: null });
    expect(applyUpdated(limited, row("a", { limitUntil: null, wakesAt: 12 }))).toMatchObject({ limitUntil: null, wakesAt: 12 });
  });

  it("takes the idle the daemon left once a failed turn was read", () => {
    expect(applyUpdated(row("a", { status: "error" }), row("a", { status: "idle" }))).toMatchObject({ status: "idle" });
  });
});

describe("a workspace's sessions from several machines", () => {
  const ids = (list: Session[]) => list.map((session) => session.id);
  const rank = (id: string) => (id.startsWith("vps") ? 1 : 0);

  it("takes one machine's answer and leaves the others' alone", () => {
    const held = [row("mac1"), row("vps1"), row("vps2")];
    const next = withListed(held, [row("vps3"), row("vps1")], new Set(["vps2"]), rank);
    expect(ids(next)).toEqual(["mac1", "vps3", "vps1"]);
  });

  it("follows the order the user gave, with new ones after", () => {
    const list = [row("mac1"), row("mac2"), row("vps1")];
    expect(ids(inOrder(list, ["vps1", "mac2"]))).toEqual(["vps1", "mac2", "mac1"]);
    expect(inOrder(list, undefined)).toBe(list);
  });
});

describe("editRegistry", () => {
  const registry = () => ({ w1: [row("a"), row("b")], w2: [row("c")] });

  it("edits rows in whichever workspace holds them and keeps the lists it left alone", () => {
    const before = registry();
    const after = editRegistry(before, [["a", (s) => ({ ...s, status: "working" })], ["c", (s) => ({ ...s, name: "C" })]]);
    expect(after.w1?.[0]).toMatchObject({ status: "working" });
    expect(after.w1?.[1]).toBe(before.w1?.[1]);
    expect(after.w2?.[0]).toMatchObject({ name: "C" });
    expect(before.w1?.[0]).toMatchObject({ status: "idle" });
  });

  it("applies the edits of one row in order", () => {
    const after = editRegistry(registry(), [["a", (s) => ({ ...s, status: "working" })], ["a", (s) => ({ ...s, status: "done" })]]);
    expect(after.w1?.[0]).toMatchObject({ status: "done" });
  });

  it("returns the same registry and lists when no row changed", () => {
    const before = registry();
    expect(editRegistry(before, [["nope", (s) => s]])).toBe(before);
    expect(editRegistry(before, [["a", (s) => s]])).toBe(before);
    const after = editRegistry(before, [["a", (s) => ({ ...s, name: "x" })]]);
    expect(after.w2).toBe(before.w2);
  });
});

describe("editQueue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());
  const edit = (id: string): [string, (s: Session) => Session] => [id, (s) => s];

  it("hands the first edit over at once and the ones close behind it together", () => {
    const batches: SessionEdit[][] = [];
    const queue = editQueue((batch) => batches.push(batch), 100);
    queue.push(...edit("a"));
    expect(batches.map((b) => b.length)).toEqual([1]);
    vi.advanceTimersByTime(30);
    queue.push(...edit("b"));
    vi.advanceTimersByTime(30);
    queue.push(...edit("c"));
    expect(batches.length).toBe(1);
    vi.advanceTimersByTime(40);
    expect(batches.map((b) => b.length)).toEqual([1, 2]);
  });

  it("goes at once again after a quiet window", () => {
    const batches: SessionEdit[][] = [];
    const queue = editQueue((batch) => batches.push(batch), 100);
    queue.push(...edit("a"));
    vi.advanceTimersByTime(500);
    queue.push(...edit("b"));
    expect(batches.map((b) => b.length)).toEqual([1, 1]);
  });

  it("takes what waits along with an edit that cannot wait", () => {
    const batches: SessionEdit[][] = [];
    const queue = editQueue((batch) => batches.push(batch), 100);
    queue.push(...edit("a"));
    queue.push(...edit("b"));
    queue.push(...edit("c"), true);
    expect(batches.map((b) => b.map(([id]) => id))).toEqual([["a"], ["b", "c"]]);
    vi.advanceTimersByTime(500);
    expect(batches.length).toBe(2);
  });

  it("drops what waits when cancelled", () => {
    const batches: SessionEdit[][] = [];
    const queue = editQueue((batch) => batches.push(batch), 100);
    queue.push(...edit("a"));
    queue.push(...edit("b"));
    queue.cancel();
    vi.advanceTimersByTime(500);
    expect(batches.length).toBe(1);
  });
});
