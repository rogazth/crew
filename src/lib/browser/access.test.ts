import { describe, expect, it } from "vitest";
import type { BrowserAccess } from "../protocol";
import { clockLeft, createAccessStore, hostOf, userAccessSetting } from "./access";

const request = (id: string, createdAt = 0, sessionId = `s-${id}`) => ({
  id,
  sessionId,
  sessionName: `Session ${id}`,
  workspaceId: "w",
  title: "Pull requests",
  url: "https://github.com/x/y/pulls",
  createdAt,
});
const state = (seq: number, ids: string[], grants: BrowserAccess["grants"] = []): BrowserAccess => ({
  seq,
  requests: ids.map((id, at) => request(id, at)),
  grants,
});

describe("access store", () => {
  it("lists every daemon's requests, oldest first, each with the machine to answer", () => {
    const store = createAccessStore();
    store.set({ seq: 1, requests: [request("b", 20)], grants: [] }, "local");
    store.set({ seq: 9, requests: [request("a", 10)], grants: [] }, "sandbox");
    expect(store.requests().map((r) => [r.id, r.env])).toEqual([
      ["a", "sandbox"],
      ["b", "local"],
    ]);
  });

  it("keeps the newest list from each daemon", () => {
    const store = createAccessStore();
    store.set(state(5, ["a"]), "local");
    store.set(state(4, ["a", "stale"]), "local");
    expect(store.requests().map((r) => r.id)).toEqual(["a"]);
    store.set(state(6, []), "local");
    expect(store.requests()).toEqual([]);
  });

  it("forgets a daemon that went or came back, and takes its next list whatever its number", () => {
    const store = createAccessStore();
    store.set(state(50, ["old"]), "local");
    store.forget("local");
    expect(store.requests()).toEqual([]);
    store.set(state(1, ["fresh"]), "local");
    expect(store.requests().map((r) => r.id)).toEqual(["fresh"]);
  });

  it("takes a request answered here off at once, and lets it go once the daemon drops it too", () => {
    const store = createAccessStore();
    store.set(state(1, ["a", "b"]), "local");
    store.drop("local", "a");
    expect(store.requests().map((r) => r.id)).toEqual(["b"]);
    store.restore("local", "a");
    expect(store.requests().map((r) => r.id)).toEqual(["a", "b"]);
    store.drop("local", "a");
    // The daemon has not heard yet: still hidden.
    store.set(state(2, ["a", "b"]), "local");
    expect(store.requests().map((r) => r.id)).toEqual(["b"]);
    // Asked again later under the same id would show again once the old one was gone.
    store.set(state(3, ["b"]), "local");
    store.set(state(4, ["a", "b"]), "local");
    expect(store.requests().map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("lists grants by name, and tells listeners only when something changes", () => {
    const store = createAccessStore();
    let heard = 0;
    store.subscribe(() => (heard += 1));
    store.set(state(1, [], [{ sessionId: "s2", sessionName: "Zed", workspaceId: "w", until: 5 }, { sessionId: "s1", sessionName: "Ada", workspaceId: "w", until: 9 }]), "local");
    expect(store.grants().map((g) => g.sessionName)).toEqual(["Ada", "Zed"]);
    store.forget("nowhere");
    expect(heard).toBe(1);
  });
});

describe("access settings", () => {
  it("stores the bare words the daemon reads", () => {
    expect(userAccessSetting.key).toBe("browser.user_access");
    expect(userAccessSetting.format("always")).toBe("always");
    expect(userAccessSetting.parse('"never"')).toBe("never");
    expect(userAccessSetting.parse(null)).toBe("ask");
    expect(userAccessSetting.parse("maybe")).toBe("ask");
  });
});

describe("time left", () => {
  it("says a clock near the end", () => {
    expect(clockLeft(102_000, 0)).toBe("1:42");
    expect(clockLeft(-5, 0)).toBe("0:00");
    expect(hostOf("https://github.com/a")).toBe("github.com");
    expect(hostOf("nope")).toBe("nope");
  });
});
