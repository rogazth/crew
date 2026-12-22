import { describe, expect, it, vi } from "vitest";
import type { BrowserLease } from "../protocol";
import { controlOf, createLeaseStore, isLocked, SUMMON_MS, whenSourced } from "./leases";

const lease = (tab: string, holder = "Ada"): BrowserLease => ({
  tab,
  workspaceId: "w",
  holder,
  sessionId: `s-${holder}`,
  until: 0,
});

function store() {
  let now = 1000;
  const timers: { at: number; fn: () => void }[] = [];
  const leases = createLeaseStore(
    () => now,
    (fn, ms) => void timers.push({ at: now + ms, fn }),
  );
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers.filter((t) => t.at <= now)) timer.fn();
  };
  let heard = 0;
  leases.subscribe(() => (heard += 1));
  return { leases, advance, heard: () => heard };
}

describe("lease store", () => {
  it("holds the leased tabs, with the same set back until they change", () => {
    const { leases, heard } = store();
    leases.set([lease("browser:a")]);
    const first = leases.held();
    expect([...first]).toEqual(["browser:a"]);
    leases.set([lease("browser:a")]);
    expect(leases.held()).toBe(first);
    expect(heard()).toBe(1);
    expect(leases.get("browser:a")?.holder).toBe("Ada");
  });

  it("a new holder of the same tab is news, though the set is the same", () => {
    const { leases, heard } = store();
    leases.set([lease("browser:a")]);
    leases.set([lease("browser:a", "Bob")]);
    expect(heard()).toBe(2);
    expect(leases.get("browser:a")?.holder).toBe("Bob");
  });

  it("a summoned tab is held until its lease takes over, or for a while", () => {
    const { leases, advance } = store();
    leases.summon("browser:b");
    expect(leases.held().has("browser:b")).toBe(true);
    advance(SUMMON_MS - 1);
    expect(leases.held().has("browser:b")).toBe(true);
    advance(1);
    expect(leases.held().has("browser:b")).toBe(false);
  });

  it("a released lease lets the tab go", () => {
    const { leases } = store();
    leases.set([lease("browser:a"), lease("browser:b")]);
    leases.set([lease("browser:b")]);
    expect([...leases.held()]).toEqual(["browser:b"]);
    expect(leases.get("browser:a")).toBeNull();
  });

  it("a list older than one already taken is dropped", () => {
    const { leases, heard } = store();
    // The event for Ada taking b arrives before the reply to a list asked for earlier.
    leases.set([lease("browser:a"), lease("browser:b")], 8);
    leases.set([lease("browser:a")], 7);
    expect([...leases.held()]).toEqual(["browser:a", "browser:b"]);
    expect(heard()).toBe(1);
    leases.set([], 9);
    expect([...leases.held()]).toEqual([]);
  });

  it("keeps each daemon's leases apart and shows them all", () => {
    const leases = createLeaseStore();
    leases.set([lease("browser:a")], 5, "local");
    leases.set([lease("browser:r")], 2, "devbox");
    expect([...leases.held()].sort()).toEqual(["browser:a", "browser:r"]);
    // One daemon's empty list does not unpin the other's tabs, and its numbers are its own.
    leases.set([], 3, "devbox");
    expect([...leases.held()]).toEqual(["browser:a"]);
    leases.set([lease("browser:old")], 1, "devbox");
    expect([...leases.held()]).toEqual(["browser:a"]);
  });
});

describe("sourceOf", () => {
  it("names the daemon whose agent holds a tab", () => {
    const { leases } = store();
    leases.set([lease("a")], 1);
    leases.set([lease("b")], 1, "vps");
    expect([leases.sourceOf("a"), leases.sourceOf("b"), leases.sourceOf("c")]).toEqual(["local", "vps", null]);
  });
});

describe("isLocked", () => {
  it("keeps the person out while an agent holds the page and has control", () => {
    expect(isLocked(lease("browser:a"))).toBe(true);
    expect(isLocked(lease("browser:a"), controlOf(lease("browser:a")))).toBe(true);
  });

  it("reads control from the lease, and hears when it changes", () => {
    const { leases, heard } = store();
    leases.set([lease("browser:a")], 1, "local");
    const before = heard();
    leases.set([{ ...lease("browser:a"), userControl: true }], 2, "local");
    expect(heard()).toBe(before + 1);
    const taken = leases.get("browser:a");
    expect(controlOf(taken)).toBe("user");
    expect(isLocked(taken, controlOf(taken))).toBe(false);
  });

  it("gives the page back with no lease, to the person in control, or on the person's own lease", () => {
    expect(isLocked(null)).toBe(false);
    expect(isLocked(lease("browser:a"), "user")).toBe(false);
    expect(isLocked({ tab: "browser:a", workspaceId: "w", holder: "you", until: 0 })).toBe(false);
  });

  it("lifts as soon as the daemon's list leaves the lease out, or the daemon goes", () => {
    const { leases } = store();
    leases.set([lease("browser:a")], 1, "local");
    expect(isLocked(leases.get("browser:a"))).toBe(true);
    leases.set([], 2, "local");
    expect(isLocked(leases.get("browser:a"))).toBe(false);
    leases.set([lease("browser:a")], 3, "remote");
    // A machine that goes offline pins nothing: the window empties its list.
    leases.set([], undefined, "remote");
    expect(isLocked(leases.get("browser:a"))).toBe(false);
  });
});

describe("whose agent a tab is, when main asks before the notice", () => {
  const lease = { tab: "browser:a", holder: "h", sessionId: "s" } as BrowserLease;

  it("answers at once when it is known", () => {
    const store = createLeaseStore(undefined, () => {});
    store.set([lease], 1, "remote");
    const found = vi.fn();
    whenSourced(store, "browser:a", found);
    expect(found).toHaveBeenCalledWith("remote");
  });

  it("waits for the notice, and answers once", () => {
    vi.useFakeTimers();
    const store = createLeaseStore(undefined, () => {});
    const found = vi.fn();
    whenSourced(store, "browser:a", found);
    expect(found).not.toHaveBeenCalled();
    store.set([lease], 1, "remote");
    vi.advanceTimersByTime(5_000);
    expect(found.mock.calls).toEqual([["remote"]]);
    vi.useRealTimers();
  });

  it("gives up with none", () => {
    vi.useFakeTimers();
    const store = createLeaseStore(undefined, () => {});
    const found = vi.fn();
    whenSourced(store, "browser:a", found);
    vi.advanceTimersByTime(2_000);
    expect(found.mock.calls).toEqual([[null]]);
    vi.useRealTimers();
  });
});
