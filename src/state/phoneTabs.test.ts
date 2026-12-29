import { describe, expect, it, vi } from "vitest";
import { browserTab, filesTab, openTab, stripOf, terminalTab, useTabs, type Tab } from "./tabs";

// A phone: the stores the strips hear from talk to crewd.
vi.mock("./frame", () => ({ useFrame: { getState: () => ({ panel: false, panelOver: false }) }, togglePanel: () => {}, endPeek: () => {} }));
vi.mock("../lib/media", () => ({ matches: (query: string) => query === "phone", PHONE: "phone", TIGHT: "tight", onMedia: () => () => {} }));
vi.mock("./sessions", () => ({}));
vi.mock("./workspaces", () => ({ useWorkspaces: { getState: () => ({ activeId: "w" }) } }));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({}));

const NEW: Tab = { key: "new", kind: "new" };
const session: Tab = { key: "session:a", kind: "session", sessionId: "a" };
const right = { tabs: [NEW], active: "new" };

function set(tabs: Tab[], active: string) {
  useTabs.setState({ side: "middle", strips: { w: { middle: { tabs, active, trail: [] }, right } } });
}

const held = () => stripOf(useTabs.getState(), "w");

describe("on a phone", () => {
  it("turns the new tab into files, a page or a terminal", () => {
    set([NEW], "new");
    openTab("w", filesTab());
    expect([held().tabs.map((tab) => tab.key), held().active]).toEqual([["files"], "files"]);

    set([NEW], "new");
    openTab("w", browserTab("p"));
    expect([held().tabs.map((tab) => tab.key), held().active]).toEqual([["browser:p"], "browser:p"]);

    set([NEW], "new");
    openTab("w", terminalTab("t"));
    expect([held().tabs.map((tab) => tab.key), held().active]).toEqual([["terminal:t"], "terminal:t"]);
  });

  it("goes to files that are already open, and the new tab is not left under them", () => {
    set([filesTab(), session, NEW], "new");
    openTab("w", filesTab());
    expect(held().tabs.map((tab) => tab.key)).toEqual(["session:a", "files"]);
    expect(held().active).toBe("files");
  });

  it("still lays a chat over the new tab, and files over a chat", () => {
    set([NEW], "new");
    openTab("w", session);
    expect(held().tabs.map((tab) => tab.key)).toEqual(["new", "session:a"]);
    expect(held().active).toBe("session:a");

    set([session, NEW], session.key);
    openTab("w", filesTab());
    expect(held().tabs.map((tab) => tab.key)).toEqual(["session:a", "new", "files"]);
    expect(held().active).toBe("files");
  });
});
