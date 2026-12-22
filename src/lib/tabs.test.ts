import { describe, expect, it } from "vitest";
import {
  NO_TABS,
  activateTab,
  closeSessionTab,
  closeTab,
  fillBlankTab,
  isSignInTab,
  isTurnTab,
  isTerminalTab,
  lastUsed,
  newBlankTab,
  newBrowserTab,
  newFileBrowserTab,
  newSignInTab,
  offPages,
  onMachine,
  openTab,
  parseTabs,
  patchBrowserTab,
  panesOf,
  persistedTabs,
  pinTab,
  relativeTo,
  reopenTab,
  bringPage,
  reorderTabs,
  selectTab,
  sessionTabId,
  stepTab,
  tabFile,
  tabTitle,
  type TabRegistry,
  type TabState,
  unpinTab,
  withRecent,
} from "./tabs";
import type { Session, Tab } from "./types";

const sessionTab = (id: string): Tab => ({ id: sessionTabId(id), kind: "session", sessionId: id });

function opened(...ids: string[]): TabState {
  return ids.reduce((state, id) => openTab(state, sessionTab(id)), NO_TABS);
}

// Each step as useTabs takes it: the change, then the order brought up to date.
const visit = (state: TabState, ...ids: string[]) =>
  ids.reduce((s, id) => withRecent(selectTab(s, sessionTabId(id))), withRecent(state));

const bot = (id: string, name = id): Session =>
  ({ id, kind: "bot", name }) as Session;
const terminal = (id: string): Session => ({ id, kind: "terminal", name: id, provider: "claude" }) as Session;

describe("newBrowserTab", () => {
  it("turns a file: URL into that file's preview tab", () => {
    expect(newBrowserTab("file:///tmp/my%20report/index.html")).toEqual(
      newFileBrowserTab("/tmp/my report/index.html", "/tmp/my report/index.html"),
    );
    expect(newBrowserTab("https://example.com")).not.toHaveProperty("file");
  });
});

describe("offPages", () => {
  const page = { id: "browser:a", kind: "browser", url: "https://a.com", title: "" } as const;
  const other = { id: "browser:b", kind: "browser", url: "https://b.com", title: "" } as const;
  const session = { id: "stub:x", kind: "stub", stub: "x" } as unknown as TabState["tabs"][number];
  const strip = (tabs: TabState["tabs"], activeId: string | null, recent?: string[]): TabState => ({ tabs, activeId, closed: [], ...(recent && { recent }) });

  it("hands the screen to the tab used last that is no page", () => {
    expect(offPages(strip([session, page, other], page.id, [page.id, other.id, session.id])).activeId).toBe(session.id);
  });
  it("shows nothing when every tab is a page", () => {
    expect(offPages(strip([page, other], page.id)).activeId).toBeNull();
  });
  it("leaves a strip alone when no page is on screen", () => {
    const state = strip([session, page], session.id);
    expect(offPages(state)).toBe(state);
  });

  it("stays on none once saved, when a page is all there is", () => {
    const state = offPages({ ...strip([page], page.id), recent: [page.id] });
    expect(state.activeId).toBeNull();
    expect(persistedTabs(state).activeId).toBeNull();
  });
});

describe("openTab", () => {
  it("adds a tab and focuses it", () => {
    const state = opened("a");
    expect(state.tabs).toHaveLength(1);
    expect(state.activeId).toBe("session:a");
  });

  it("focuses a tab that is already open instead of doubling it", () => {
    const state = openTab(opened("a", "b"), sessionTab("a"));
    expect(state.tabs).toHaveLength(2);
    expect(state.activeId).toBe("session:a");
  });
});

describe("the recent order", () => {
  const recent = (state: TabState) => state.recent?.map((id) => id.slice("session:".length));

  it("puts the tab on screen first, each tab once", () => {
    expect(recent(visit(opened("a", "b", "c"), "a", "b", "a"))).toEqual(["a", "b", "c"]);
  });

  it("forgets a tab that closes", () => {
    const state = withRecent(closeTab(visit(opened("a", "b", "c"), "b", "a"), "session:b"));
    expect(recent(state)).toEqual(["a", "c"]);
    expect(recent(withRecent(closeSessionTab(state, "c")))).toEqual(["a"]);
  });

  it("gives the same state back when nothing moved", () => {
    const state = visit(opened("a", "b"), "a");
    expect(withRecent(state)).toBe(state);
  });

  it("brings back the tab last on screen of those asked for, not the rightmost", () => {
    const state = visit(opened("a1", "a2", "m1"), "a1", "m1");
    expect(lastUsed(state, (tab) => tab.id.startsWith("session:a"))?.id).toBe("session:a1");
    expect(lastUsed(state)?.id).toBe("session:m1");
    expect(lastUsed(state, () => false)).toBeNull();
  });

  it("without a recent order, takes the active tab, then the rightmost", () => {
    const old: TabState = { tabs: opened("a1", "a2", "m1").tabs, activeId: "session:a1", closed: [] };
    expect(lastUsed(old, (tab) => tab.id !== "session:m1")?.id).toBe("session:a1");
    expect(lastUsed(old, (tab) => tab.id !== "session:a1")?.id).toBe("session:m1");
  });
});

describe("closeTab", () => {
  // Tabs as useTabs opens them: a link from the tab on screen, or one opened for a quick look.
  const link = (state: TabState, id: string, background = false) =>
    withRecent(openTab(state, sessionTab(id), { opener: state.activeId!, background }));
  const look = (state: TabState, id: string) => withRecent(openTab(state, sessionTab(id), { lookup: true }));
  const order = (state: TabState) => state.tabs.map((tab) => tab.id.slice("session:".length));

  it("hands the screen to the neighbour, not the tab last on screen", () => {
    const state = visit(opened("a", "b", "c", "d", "e"), "a", "c");
    expect(closeTab(state, "session:c").activeId).toBe("session:d");
  });

  it("opens a link beside its tab, and its tabs behind past the ones it already opened", () => {
    let state = visit(opened("a", "b", "c"), "a");
    state = link(state, "x", true);
    state = link(state, "y", true);
    expect(order(state)).toEqual(["a", "x", "y", "b", "c"]);
    state = link(state, "z");
    expect(order(state)).toEqual(["a", "z", "x", "y", "b", "c"]);
  });

  it("closing a link's tab goes back to the tab it came from", () => {
    const state = link(visit(opened("a", "b", "c"), "a"), "x");
    expect(closeTab(state, "session:x").activeId).toBe("session:a");
  });

  it("walks a tab's links before going back to it", () => {
    let state = visit(opened("a", "b"), "a");
    state = link(link(link(state, "x", true), "y", true), "z", true);
    state = withRecent(selectTab(state, "session:x"));
    state = withRecent(closeTab(state, "session:x"));
    expect(state.activeId).toBe("session:y");
    state = withRecent(closeTab(state, "session:y"));
    expect(state.activeId).toBe("session:z");
    expect(closeTab(state, "session:z").activeId).toBe("session:a");
  });

  it("hands a closed tab's links to the tab it came from", () => {
    let state = visit(opened("a", "b"), "a");
    state = link(state, "x", true);
    state = withRecent(selectTab(state, "session:x"));
    state = link(state, "z", true);
    expect(order(state)).toEqual(["a", "x", "z", "b"]);
    state = withRecent(closeTab(state, "session:x"));
    expect(state.activeId).toBe("session:z");
    expect(state.openers).toEqual({ "session:z": "session:a" });
  });

  it("a link opened in front starts a new family", () => {
    let state = link(visit(opened("a", "b"), "a"), "x");
    state = link(state, "y");
    expect(state.openers).toEqual({ "session:y": "session:x" });
  });

  it("forgets who opened what once the user jumps outside the family", () => {
    let state = link(visit(opened("a", "b", "c"), "a"), "x");
    state = withRecent(selectTab(state, "session:c"));
    state = withRecent(selectTab(state, "session:x"));
    expect(closeTab(state, "session:x").activeId).toBe("session:b");
  });

  it("a tab opened for a quick look hands back where you were, until another tab comes up", () => {
    const base = visit(opened("a", "b", "c"), "a");
    const quick = look(base, "q");
    expect(order(quick)).toEqual(["a", "b", "c", "q"]);
    expect(closeTab(quick, "session:q").activeId).toBe("session:a");
    const left = withRecent(selectTab(withRecent(selectTab(quick, "session:a")), "session:q"));
    expect(closeTab(left, "session:q").activeId).toBe("session:c");
  });

  it("skips a tab of the family that is folded away", () => {
    let state = visit(opened("a", "b"), "a");
    state = link(link(state, "x", true), "y", true);
    state = withRecent(selectTab(state, "session:x"));
    expect(closeTab(state, "session:x", (tab) => tab.id !== "session:y").activeId).toBe("session:a");
  });

  it("moves focus to the right neighbour without a recent order", () => {
    const state = closeTab(selectTab(opened("a", "b", "c"), "session:b"), "session:b");
    expect(state.activeId).toBe("session:c");
  });

  it("falls back to the left when the closed tab was last", () => {
    const state = closeTab(opened("a", "b"), "session:b");
    expect(state.activeId).toBe("session:a");
  });

  it("leaves focus alone when another tab was closed", () => {
    const state = closeTab(selectTab(opened("a", "b", "c"), "session:a"), "session:c");
    expect(state.activeId).toBe("session:a");
  });

  it("ignores a tab that is not open", () => {
    const before = opened("a");
    expect(closeTab(before, "session:zzz")).toBe(before);
  });

  it("remembers what was closed so it can come back", () => {
    const state = reopenTab(closeTab(opened("a", "b"), "session:b"));
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:a", "session:b"]);
    expect(state.activeId).toBe("session:b");
  });

  it("brings a closed tab back where it was in the strip", () => {
    const state = reopenTab(closeTab(opened("a", "b", "c"), "session:b"));
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:a", "session:b", "session:c"]);
    expect(state.activeId).toBe("session:b");
  });

  it("brings the first tab back first", () => {
    const state = reopenTab(closeTab(opened("a", "b"), "session:a"));
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:a", "session:b"]);
  });

  it("brings back tabs closed side by side in their order, whichever closed first", () => {
    const strip = opened("a", "b", "c", "d");
    const leftFirst = reopenTab(reopenTab(closeTab(closeTab(strip, "session:b"), "session:c")));
    const rightFirst = reopenTab(reopenTab(closeTab(closeTab(strip, "session:c"), "session:b")));
    for (const state of [leftFirst, rightFirst])
      expect(state.tabs.map((tab) => tab.id)).toEqual(["session:a", "session:b", "session:c", "session:d"]);
  });

  it("falls back to where it stood when the tab left of it has closed too", () => {
    let state = closeTab(opened("a", "b", "c", "d"), "session:c");
    state = closeSessionTab(state, "b");
    expect(reopenTab(state).tabs.map((tab) => tab.id)).toEqual(["session:a", "session:d", "session:c"]);
  });

  it("forgets where it was once it is open again", () => {
    const state = reopenTab(closeTab(opened("a", "b", "c"), "session:b"));
    expect(state.tabs[1]).toEqual(sessionTab("b"));
  });

  it("keeps only the last ten closed tabs", () => {
    let state = opened(...Array.from({ length: 12 }, (_, n) => `s${n}`));
    for (let n = 0; n < 12; n += 1) state = closeTab(state, `session:s${n}`);
    expect(state.closed).toHaveLength(10);
  });
});

describe("closeSessionTab", () => {
  it("does not offer to reopen a tab whose session is gone", () => {
    const state = closeSessionTab(opened("a", "b"), "b");
    expect(state.tabs).toHaveLength(1);
    expect(state.closed).toHaveLength(0);
  });

  it("is a no-op when the session had no tab", () => {
    const before = opened("a");
    expect(closeSessionTab(before, "b")).toBe(before);
  });
});

describe("stepTab", () => {
  it("wraps forwards and backwards", () => {
    const state = opened("a", "b", "c");
    expect(stepTab(state, 1).activeId).toBe("session:a");
    expect(stepTab(selectTab(state, "session:a"), -1).activeId).toBe("session:c");
  });

  it("does nothing without tabs", () => {
    expect(stepTab(NO_TABS, 1)).toBe(NO_TABS);
  });
});

describe("activateTab", () => {
  it("counts from zero, and -1 is the last tab", () => {
    const state = opened("a", "b", "c");
    expect(activateTab(state, 0).activeId).toBe("session:a");
    expect(activateTab(state, -1).activeId).toBe("session:c");
  });

  it("keeps the state object when the index is out of range", () => {
    const state = opened("a");
    expect(activateTab(state, 7)).toBe(state);
  });
});

describe("reorderTabs", () => {
  const ids = (state: TabState) => state.tabs.map((tab) => tab.id);

  it("takes the dragged order and keeps focus on the same tab", () => {
    const state = reorderTabs(opened("a", "b", "c"), ["session:c", "session:a", "session:b"]);
    expect(ids(state)).toEqual(["session:c", "session:a", "session:b"]);
    expect(state.activeId).toBe("session:c");
  });

  it("keeps the state object when nothing moved", () => {
    const state = opened("a", "b");
    expect(reorderTabs(state, ["session:a", "session:b"])).toBe(state);
  });

  it("drops a stale order that misses, invents or repeats a tab", () => {
    const state = opened("a", "b");
    expect(reorderTabs(state, ["session:b"])).toBe(state);
    expect(reorderTabs(state, ["session:b", "session:x"])).toBe(state);
    expect(reorderTabs(state, ["session:b", "session:b", "session:a"])).toBe(state);
  });
});

describe("file pages", () => {
  const pdf = newFileBrowserTab("/repo/docs/manual.pdf", "docs/manual.pdf");

  it("are one tab per file, named after it", () => {
    expect(pdf).toEqual({
      id: "browser:file:/repo/docs/manual.pdf",
      kind: "browser",
      url: "",
      title: "manual.pdf",
      file: { path: "/repo/docs/manual.pdf", relative: "docs/manual.pdf" },
    });
    const state = openTab(openTab(NO_TABS, pdf), newFileBrowserTab("/repo/docs/manual.pdf", "docs/manual.pdf"));
    expect(state.tabs).toHaveLength(1);
  });

  it("keep their title but never the URL of one run", () => {
    const state = openTab(NO_TABS, pdf);
    const next = patchBrowserTab(state, pdf.id, { url: "crew-file://a1b2/docs/manual.pdf", title: "Manual" });
    expect(next.tabs[0]).toMatchObject({ url: "", title: "Manual" });
  });

  it("name their file, as an editor tab does", () => {
    expect(tabFile(pdf)).toEqual({ path: "/repo/docs/manual.pdf", relative: "docs/manual.pdf" });
    expect(tabFile({ id: "file:/repo/a.ts", kind: "file", path: "/repo/a.ts", relative: "a.ts" })).toEqual({
      path: "/repo/a.ts",
      relative: "a.ts",
    });
    expect(tabFile(sessionTab("a"))).toBeNull();
    expect(tabFile(null)).toBeNull();
  });

  it("come back from disk", () => {
    const raw = JSON.stringify({ tabs: [pdf], activeId: pdf.id });
    expect(parseTabs(raw).tabs).toEqual([pdf]);
  });
});

describe("parseTabs", () => {
  it("turns a PDF's file tab, saved before pages showed them, into its page", () => {
    const raw = JSON.stringify({
      tabs: [
        { id: "file:/repo/docs/manual.pdf", kind: "file", path: "/repo/docs/manual.pdf", relative: "docs/manual.pdf", pinned: true },
        { id: "file:/repo/index.html", kind: "file", path: "/repo/index.html", relative: "index.html" },
      ],
      activeId: "file:/repo/docs/manual.pdf",
    });
    const state = parseTabs(raw);
    expect(state.tabs).toEqual([
      { ...newFileBrowserTab("/repo/docs/manual.pdf", "docs/manual.pdf"), pinned: true },
      { id: "file:/repo/index.html", kind: "file", path: "/repo/index.html", relative: "index.html" },
    ]);
    expect(state.activeId).toBe("browser:file:/repo/docs/manual.pdf");
  });

  it("drops a page whose file is malformed", () => {
    const raw = JSON.stringify({
      tabs: [{ id: "browser:file:/x.pdf", kind: "browser", url: "", title: "x.pdf", file: { path: 3 } }],
    });
    expect(parseTabs(raw).tabs).toEqual([]);
  });

  it("restores what was written", () => {
    const raw = JSON.stringify({ tabs: [sessionTab("a")], activeId: "session:a" });
    expect(parseTabs(raw).tabs).toHaveLength(1);
    expect(parseTabs(raw).activeId).toBe("session:a");
  });

  it("drops rows that no longer parse instead of throwing", () => {
    const raw = JSON.stringify({
      tabs: [sessionTab("a"), { id: "broken", kind: "file" }, { kind: "session" }],
      activeId: "session:a",
    });
    expect(parseTabs(raw).tabs.map((tab) => tab.id)).toEqual(["session:a"]);
  });

  it("drops a side chat saved before it was removed", () => {
    const raw = JSON.stringify({
      tabs: [sessionTab("a"), { id: "stub:sidechat", kind: "stub", stub: "sidechat", title: "Side Chat" }],
      activeId: "stub:sidechat",
    });
    expect(parseTabs(raw).tabs.map((tab) => tab.id)).toEqual(["session:a"]);
    expect(parseTabs(raw).activeId).toBe("session:a");
  });

  it("falls back to the first tab when the active one did not survive", () => {
    const raw = JSON.stringify({ tabs: [sessionTab("a")], activeId: "session:gone" });
    expect(parseTabs(raw).activeId).toBe("session:a");
  });

  it("answers with nothing for junk", () => {
    expect(parseTabs("not json")).toEqual(NO_TABS);
    expect(parseTabs(null)).toEqual(NO_TABS);
    expect(parseTabs("[]")).toEqual(NO_TABS);
  });

  it("restores the recent order, without tabs that did not survive", () => {
    const raw = JSON.stringify({
      tabs: [sessionTab("a"), sessionTab("b")],
      activeId: "session:b",
      recent: ["session:b", "session:gone", "session:a", 7],
    });
    expect(parseTabs(raw).recent).toEqual(["session:b", "session:a"]);
  });

  it("reads a strip saved before the recent order as having none", () => {
    const raw = JSON.stringify({ tabs: [sessionTab("a")], activeId: "session:a" });
    expect(parseTabs(raw).recent).toBeUndefined();
  });

  it("never restores the reopen stack", () => {
    const raw = JSON.stringify({ tabs: [sessionTab("a")], activeId: null, closed: [sessionTab("b")] });
    expect(parseTabs(raw).closed).toEqual([]);
  });
});

describe("what a tab is", () => {
  const sessions = [bot("a", "Planner"), terminal("t")];

  it("counts every session tab as a chat, and none as a terminal", () => {
    expect(isTurnTab(sessionTab("a"), sessions)).toBe(true);
    expect(isTurnTab(sessionTab("t"), sessions)).toBe(true);
    expect(isTurnTab(sessionTab("ghost"), sessions)).toBe(false);
    expect(isTerminalTab(sessionTab("t"))).toBe(false);
    expect(isTerminalTab(sessionTab("a"))).toBe(false);
  });

  it("counts the terminal stub as a terminal", () => {
    const stub: Tab = { id: "stub:terminal", kind: "stub", stub: "terminal", title: "Terminal" };
    expect(isTerminalTab(stub)).toBe(true);
    expect(isTurnTab(stub, sessions)).toBe(false);
  });

  it("titles a tab after its session, its file or its stub", () => {
    expect(tabTitle(sessionTab("a"), sessions)).toBe("Planner");
    expect(tabTitle({ id: "f", kind: "file", path: "/w/src/a.ts", relative: "src/a.ts" }, sessions)).toBe("a.ts");
    expect(tabTitle({ id: "s", kind: "stub", stub: "terminal", title: "Terminal" }, sessions)).toBe("Terminal");
  });

  it("says Untitled for a session that is gone", () => {
    expect(tabTitle(sessionTab("ghost"), sessions)).toBe("Untitled");
  });
});

describe("a sign-in terminal", () => {
  const signIn = { sessionId: "s1", server: "sentry", command: ["claude", "mcp", "login", "sentry"] };

  it("is a terminal in the worktree it was asked from, titled after its server", () => {
    const tab = newSignInTab("/w/feature", signIn);
    expect(tab).toMatchObject({ kind: "stub", stub: "terminal", title: "Sign in to sentry", worktree: "/w/feature", signIn });
    expect(isTerminalTab(tab)).toBe(true);
    expect(newSignInTab(null, signIn).id).not.toBe(tab.id);
  });

  it("titles a provider's login on its own, and keeps it off disk too", () => {
    const tab = newSignInTab("/w", { sessionId: "s1", command: ["claude", "auth", "login"] }, "Sign in to Claude");
    expect(tab).toMatchObject({ title: "Sign in to Claude", signIn: { sessionId: "s1", command: ["claude", "auth", "login"] } });
    expect(tab.kind === "stub" && tab.signIn?.server).toBeUndefined();
    expect(isSignInTab(tab)).toBe(true);
    expect(persistedTabs(openTab(opened("a"), tab)).tabs.map((row) => row.id)).toEqual([sessionTabId("a")]);
  });

  it("is never written to disk, while the tabs around it are", () => {
    const login = newSignInTab(null, signIn);
    const state = openTab(opened("a"), login);
    expect(isSignInTab(login)).toBe(true);
    expect(persistedTabs(state).tabs.map((tab) => tab.id)).toEqual([sessionTabId("a")]);
    expect(persistedTabs(state).activeId).toBeNull();
  });
});

describe("relativeTo", () => {
  it("shortens a path inside the workspace", () => {
    expect(relativeTo("/w", "/w/src/a.ts")).toBe("src/a.ts");
    expect(relativeTo("/w/", "/w/src/a.ts")).toBe("src/a.ts");
  });

  it("leaves a path outside it alone", () => {
    expect(relativeTo("/w", "/etc/hosts")).toBe("/etc/hosts");
    expect(relativeTo("/w", "/workspace-other/a.ts")).toBe("/workspace-other/a.ts");
  });
});

describe("panesOf", () => {
  const stub: Tab = { id: "stub:terminal", kind: "stub", stub: "terminal", title: "Terminal" };
  const registry = {
    one: { tabs: [sessionTab("a"), stub], activeId: "stub:terminal", closed: [] },
    two: { tabs: [stub], activeId: "stub:terminal", closed: [] },
  };

  it("mounts every tab of every restored workspace", () => {
    expect(panesOf(registry, "one").map((pane) => pane.id)).toEqual([
      "one/session:a",
      "one/stub:terminal",
      "two/stub:terminal",
    ]);
  });

  it("shows only the active tab of the active workspace", () => {
    const visible = panesOf(registry, "one").filter((pane) => pane.visible);
    expect(visible.map((pane) => pane.id)).toEqual(["one/stub:terminal"]);
  });

  it("shows nothing while no workspace is active", () => {
    expect(panesOf(registry, null).some((pane) => pane.visible)).toBe(false);
  });

  describe("keeps every pane in its place, whatever moves around it", () => {
    const page = (id: string): Tab => ({ id: `browser:${id}`, kind: "browser", url: `https://${id}.test`, title: "" });
    const order = (reg: TabRegistry) => panesOf(reg, "one").map((pane) => pane.id);
    const strip = (...tabs: Tab[]): TabState => ({ tabs, activeId: tabs[0]!.id, closed: [] });
    const [a, b, c, d] = [page("a"), page("b"), page("c"), page("d")] as [Tab, Tab, Tab, Tab];
    const base: TabRegistry = { one: strip(a, b, sessionTab("s"), c, d), two: strip(page("e"), page("f")) };

    it("after the strip is dragged", () => {
      const ids = ["browser:d", "browser:a", "session:s", "browser:b", "browser:c"];
      expect(order({ ...base, one: reorderTabs(base.one!, ids) })).toEqual(order(base));
    });

    it("after a tab is pinned or unpinned", () => {
      const pinned = pinTab(base.one!, "browser:c");
      expect(order({ ...base, one: pinned })).toEqual(order(base));
      expect(order({ ...base, one: unpinTab(pinned, "browser:c") })).toEqual(order(base));
    });

    it("after the workspaces change places in the registry", () => {
      expect(order({ two: base.two!, one: base.one! })).toEqual(order(base));
    });

    it("after a tab opens beside its opener, and the others stay as they were", () => {
      const e = page("x");
      const next = order({ ...base, one: openTab(base.one!, e, { opener: "browser:a" }) });
      expect(next.filter((id) => id !== "one/browser:x")).toEqual(order(base));
    });

    it("after a tab closes", () => {
      const next = order({ ...base, one: closeTab(base.one!, "browser:b") });
      expect(next).toEqual(order(base).filter((id) => id !== "one/browser:b"));
    });

    it("also when the workspace ids and tab ids of two panes share a prefix", () => {
      const reg: TabRegistry = { a: strip(page("1")), "a/b": strip(page("2")) };
      const shuffled: TabRegistry = { "a/b": reg["a/b"]!, a: reg.a! };
      expect(panesOf(shuffled, "a").map((pane) => pane.id)).toEqual(panesOf(reg, "a").map((pane) => pane.id));
    });
  });
});

describe("pinned tabs", () => {
  const ids = (state: TabState) => state.tabs.map((tab) => tab.id);

  it("pin after the pinned ones, and unpin to the head of the rest", () => {
    let state = opened("a", "b", "c");
    state = pinTab(state, "session:c");
    state = pinTab(state, "session:b");
    expect(ids(state)).toEqual(["session:c", "session:b", "session:a"]);
    state = unpinTab(state, "session:c");
    expect(ids(state)).toEqual(["session:b", "session:c", "session:a"]);
    expect(state.tabs[1]).not.toHaveProperty("pinned");
  });

  it("a tab opened beside a pinned one lands past them all", () => {
    let state = pinTab(pinTab(opened("a", "b", "c"), "session:a"), "session:b");
    state = openTab(state, sessionTab("d"), { after: "session:a" });
    expect(ids(state)).toEqual(["session:a", "session:b", "session:d", "session:c"]);
  });

  it("a pinned tab reopens pinned, among the pinned", () => {
    let state = pinTab(opened("a", "b"), "session:b");
    state = reopenTab(closeTab(state, "session:b"));
    expect(ids(state)).toEqual(["session:b", "session:a"]);
    expect(state.tabs[0]?.pinned).toBe(true);
  });

  it("a drag never mixes pinned and unpinned", () => {
    const state = pinTab(opened("a", "b"), "session:a");
    expect(reorderTabs(state, ["session:b", "session:a"])).toBe(state);
  });

  it("restores pinned ones first", () => {
    const raw = JSON.stringify({
      tabs: [sessionTab("a"), { ...sessionTab("b"), pinned: true }],
      activeId: "session:a",
      collapsed: ["/wt"],
    });
    const state = parseTabs(raw);
    expect(ids(state)).toEqual(["session:b", "session:a"]);
    expect(state.collapsed).toEqual(["/wt"]);
  });
});

describe("blank tabs", () => {
  // As ⌘T opens one, and as useTabs opens a pick while it is on screen.
  const blankOver = (state: TabState) => {
    const blank = newBlankTab(null);
    return { blank, state: withRecent(openTab(state, blank, { lookup: true })) };
  };
  const pick = (state: TabState, id: string) =>
    withRecent(openTab(state, sessionTab(id), { lookup: true, ...(state.activeId?.startsWith("blank:") && { into: state.activeId }) }));
  const ids = (state: TabState) => state.tabs.map((tab) => tab.id);

  it("is a new tab each time", () => {
    expect(newBlankTab(null).id).not.toBe(newBlankTab(null).id);
  });

  it("becomes what is picked in it, in its seat, and still hands back where ⌘T was pressed", () => {
    const base = visit(opened("a", "b", "c"), "a");
    const { blank, state } = blankOver(base);
    const moved = withRecent(reorderTabs(state, [sessionTabId("a"), blank.id, sessionTabId("b"), sessionTabId("c")]));
    const filled = pick(moved, "x");
    expect(ids(filled)).toEqual([sessionTabId("a"), sessionTabId("x"), sessionTabId("b"), sessionTabId("c")]);
    expect(filled.activeId).toBe(sessionTabId("x"));
    expect(closeTab(filled, sessionTabId("x")).activeId).toBe(sessionTabId("a"));
  });

  it("goes when its pick is already open, which comes up", () => {
    const { state } = blankOver(visit(opened("a", "b"), "a"));
    const next = pick(state, "b");
    expect(ids(next)).toEqual([sessionTabId("a"), sessionTabId("b")]);
    expect(next.activeId).toBe(sessionTabId("b"));
    expect(next.closed).toEqual([]);
  });

  it("is left alone by a tab opened while another is on screen", () => {
    const { blank, state } = blankOver(opened("a"));
    const away = withRecent(selectTab(state, sessionTabId("a")));
    expect(ids(pick(away, "x"))).toEqual([sessionTabId("a"), blank.id, sessionTabId("x")]);
  });

  it("fills in place, behind, when the screen moved on while its pick was on its way", () => {
    const { blank, state } = blankOver(opened("a"));
    const away = withRecent(selectTab(state, sessionTabId("a")));
    const filled = fillBlankTab(away, blank.id, sessionTab("x"));
    expect(ids(filled)).toEqual([sessionTabId("a"), sessionTabId("x")]);
    expect(filled.activeId).toBe(sessionTabId("a"));
  });

  it("lands nowhere once the blank tab is closed", () => {
    const { blank, state } = blankOver(opened("a"));
    const gone = closeTab(state, blank.id);
    expect(fillBlankTab(gone, blank.id, sessionTab("x"))).toBe(gone);
  });

  it("stays out of the reopen stack and is never pinned", () => {
    const { blank, state } = blankOver(opened("a"));
    expect(closeTab(state, blank.id).closed).toEqual([]);
    expect(pinTab(state, blank.id)).toBe(state);
  });

  it("is not written to disk, which comes back on the tab used before it", () => {
    const { blank, state } = blankOver(visit(opened("a", "b"), "a"));
    const saved = persistedTabs(state);
    expect(saved.tabs.map((tab) => tab.id)).not.toContain(blank.id);
    expect(saved.activeId).toBe(sessionTabId("a"));
  });

  it("is titled New tab", () => {
    expect(tabTitle(newBlankTab(null), [])).toBe("New tab");
  });
});

describe("bringPage", () => {
  const page = (id: string, url = `https://${id}.test`): Tab => ({ id: `browser:${id}`, kind: "browser", url, title: id });
  const strip = () => [page("p"), page("q")].reduce((state, tab) => openTab(state, tab), opened("a"));

  it("selects a page that is open", () => {
    const state = bringPage(selectTab(strip(), "session:a"), "browser:p");
    expect(state.activeId).toBe("browser:p");
    expect(state.tabs).toHaveLength(3);
  });

  it("brings a page closed this run back where it was, out of the closed tabs", () => {
    const state = bringPage(closeTab(strip(), "browser:p"), "browser:p");
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:a", "browser:p", "browser:q"]);
    expect(state.activeId).toBe("browser:p");
    expect(state.closed.some((tab) => tab.id === "browser:p")).toBe(false);
  });

  it("opens a page known only by its saved stack under the same id, and leaves the strip alone with neither", () => {
    const state = bringPage(opened("a"), "browser:gone", { url: "https://gone.test/x", title: "Gone" });
    expect(state.tabs.at(-1)).toEqual({ id: "browser:gone", kind: "browser", url: "https://gone.test/x", title: "Gone" });
    expect(state.activeId).toBe("browser:gone");
    const before = opened("a");
    expect(bringPage(before, "browser:none")).toBe(before);
  });
});

describe("onMachine", () => {
  const file = { id: "file:/a.ts", kind: "file", path: "/a.ts", relative: "a.ts" } as const;

  it("makes the same file on two machines two tabs, once", () => {
    const there = onMachine(file, "vps");
    expect(there).toMatchObject({ id: "file:/a.ts#vps", machine: "vps" });
    expect(onMachine(there, "vps").id).toBe("file:/a.ts#vps");
    expect(onMachine(file, "vps", true)).toMatchObject({ id: "file:/a.ts", machine: "vps" });
  });

  it("keeps a page's id, which is already its own", () => {
    const page = newBrowserTab("https://example.com");
    expect(onMachine(page, "vps")).toEqual({ ...page, machine: "vps" });
  });

  it("comes back from disk on its machine", () => {
    const there = onMachine(file, "vps");
    const state = openTab(NO_TABS, there);
    expect(parseTabs(JSON.stringify(state)).tabs).toEqual([there]);
  });
});
