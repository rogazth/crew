import { describe, expect, it } from "vitest";
import type { AgentBrowserTab } from "../protocol";
import { createAgentPagesStore, createHandoffs, HANDOFF_MS, pageLabel, pagesOf, usedAgo } from "./agentPages";

const tab = (id: string, sessionId: string | undefined, lastUsedAt = 0, extra: Partial<AgentBrowserTab> = {}): AgentBrowserTab => ({
  tab: `agent:${id}`,
  workspaceId: "w",
  ...(sessionId ? { sessionId } : {}),
  sessionName: sessionId ? `Session ${sessionId}` : "you",
  device: "desktop",
  url: `https://${id}.example.com/`,
  title: id,
  loading: false,
  lastUsedAt,
  ...extra,
});

describe("agent pages store", () => {
  it("keeps every daemon's newest list, most recently used first", () => {
    const store = createAgentPagesStore();
    store.set({ seq: 2, tabs: [tab("a", "s1", 10)] }, "local");
    store.set({ seq: 1, tabs: [tab("b", "s1", 20)] }, "sandbox");
    store.set({ seq: 1, tabs: [tab("stale", "s1", 99)] }, "local");
    expect(store.all().map((page) => [page.tab, page.env])).toEqual([
      ["agent:b", "sandbox"],
      ["agent:a", "local"],
    ]);
  });

  it("drops a daemon's pages when it goes, and takes its next list whatever its number", () => {
    const store = createAgentPagesStore();
    store.set({ seq: 40, tabs: [tab("a", "s1")] }, "local");
    store.forget("local");
    expect(store.all()).toEqual([]);
    store.set({ seq: 1, tabs: [tab("b", "s1")] }, "local");
    expect(store.all().map((page) => page.tab)).toEqual(["agent:b"]);
  });
});

describe("pagesOf", () => {
  it("groups a session's pages and its subagents', the session first", () => {
    const store = createAgentPagesStore();
    store.set(
      { seq: 1, tabs: [tab("a", "parent", 1), tab("b", "kid-z", 2), tab("c", "kid-a", 3), tab("d", "other", 4), tab("e", undefined, 5)] },
      "local",
    );
    const groups = pagesOf(store.all(), ["parent", "kid-z", "kid-a"]);
    expect(groups.map((g) => [g.sessionId, g.pages.map((p) => p.tab)])).toEqual([
      ["parent", ["agent:a"]],
      ["kid-a", ["agent:c"]],
      ["kid-z", ["agent:b"]],
    ]);
    expect(pagesOf(store.all(), ["nobody"])).toEqual([]);
  });
});

describe("labels", () => {
  it("reads a page still loading by its host", () => {
    expect(pageLabel({ title: "  ", url: "https://shop.example.com/cart" })).toBe("shop.example.com");
    expect(pageLabel({ title: "", url: "about:blank" })).toBe("New page");
    expect(pageLabel({ title: "Cart", url: "x" })).toBe("Cart");
    expect(usedAgo(0, 30_000)).toBe("just now");
    expect(usedAgo(0, 4 * 60_000)).toBe("4 min ago");
    expect(usedAgo(0, 3 * 3_600_000)).toBe("3 h ago");
    expect(usedAgo(0, 50 * 3_600_000)).toBe("2 d ago");
  });
});

describe("handoffs", () => {
  it("brings to the front a tab the person asked for, once, and only for a while", () => {
    const handoffs = createHandoffs();
    handoffs.expect("https://a.example.com/", 0);
    expect(handoffs.take("https://other.example.com/", 10)).toBe(true);
    expect(handoffs.take("https://a.example.com/", 20)).toBe(false);
    handoffs.expect("https://a.example.com/", 0);
    handoffs.expect("https://b.example.com/", 0);
    expect(handoffs.take("https://c.example.com/", 10)).toBe(false);
    expect(handoffs.take("https://b.example.com/", 10)).toBe(true);
    expect(handoffs.take("https://a.example.com/", HANDOFF_MS + 1)).toBe(false);
  });
});
