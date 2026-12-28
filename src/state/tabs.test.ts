import { describe, expect, it, vi } from "vitest";
import { browserTab, closed, closes, closeTab, moveTab, onRightEmptied, keptStrips, merged, moved, onTabClosed, oneNewTab, opened, openNewTab, openTerminal, reopened, shut, wentTo, withoutBotTabs, withRight, useTabs, type Closing, type Sides, type Strip, type Tab, type TabSide } from "./tabs";

// Only the strips are under test: the stores they hear from talk to crewd.
const frame = vi.hoisted(() => ({ panel: true }));
vi.mock("./frame", () => ({ useFrame: { getState: () => frame }, togglePanel: () => void (frame.panel = !frame.panel) }));
vi.mock("../lib/media", () => ({ matches: () => false, TIGHT: "", PHONE: "" }));
vi.mock("./sessions", () => ({}));
vi.mock("./workspaces", () => ({ useWorkspaces: { getState: () => ({ activeId: "w" }) } }));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({}));

type T = { key: string; kind: string };
/** `trail`: the tabs the open one was opened from. */
const strip = (active: string, tabs: string, trail = ""): Strip<T> => ({
  active,
  tabs: [...tabs].map((key) => ({ key, kind: key === "+" ? "new" : "session" })),
  trail: [...trail],
});
const said = (held: Strip<T>) => `${held.tabs.map((tab) => (tab.key === held.active ? `[${tab.key}]` : tab.key)).join("")}`;
const both = (sides: Sides<T>) => `${said(sides.middle)} | ${said(sides.right)}`;
const sides = (middle: Strip<T>, right: Strip<T> = strip("+", "+")): Sides<T> => ({ middle, right });
const tab = (key: string): T => ({ key, kind: key === "+" ? "new" : "session" });
const blank = () => tab("+");
const without = (held: Strip<T>, keys: string) => closed(held, (one) => keys.includes(one.key), blank);

describe("kept, when the window closes", () => {
  const page = (id: string, isPrivate = false) => browserTab(id, isPrivate);
  it("is everything but the private pages, and never an empty strip", () => {
    const held = { middle: { tabs: [page("a"), page("b", true)], active: "browser:b", trail: ["browser:a"] }, right: { tabs: [page("c", true)], active: "browser:c" } };
    const { w } = keptStrips({ w: held });
    expect([w!.middle.tabs, w!.middle.active]).toEqual([[page("a")], "browser:a"]);
    expect(w!.right).toEqual({ tabs: [{ key: "new", kind: "new" }], active: "new" });
  });

  it("nor is a private one opened again once closed", () => {
    const one: T & { private?: true } = { key: "p", kind: "browser", private: true };
    const { reopen } = shut({ middle: { tabs: [one, tab("a")], active: "p" }, right: strip("+", "+") }, "middle", () => true, blank);
    expect(reopen?.map(({ tab }) => tab.key)).toEqual(["a"]);
  });
});

describe("opened", () => {
  it("goes to a tab that is there, and changes nothing when it is the open one", () => {
    const held = strip("a", "ab");
    expect(said(opened(held, tab("b")))).toBe("a[b]");
    expect(opened(held, tab("a"))).toBe(held);
  });

  it("comes in after the open tab, and a new tab at the end", () => {
    expect(said(opened(strip("a", "ab"), tab("c")))).toBe("a[c]b");
    expect(said(opened(strip("a", "ab"), tab("+")))).toBe("ab[+]");
  });

  it("goes to the new tab there is instead of opening another", () => {
    expect(said(opened(strip("a", "+a"), blank()))).toBe("[+]a");
  });

  it("takes the place of an open new tab", () => {
    expect(said(opened(strip("+", "a+b"), tab("c")))).toBe("a[c]b");
  });
});

describe("closed", () => {
  it("hands over to the tab after it, or before it at the end", () => {
    expect(said(without(strip("b", "abc"), "b"))).toBe("a[c]");
    expect(said(without(strip("c", "abc"), "c"))).toBe("a[b]");
  });

  it("goes back to the tab it was opened from, and from there to the one before", () => {
    const c = opened(opened(strip("a", "ax"), tab("b")), tab("c"));
    expect(said(c)).toBe("ab[c]x");
    expect(said(without(c, "c"))).toBe("a[b]x");
    expect(said(without(without(c, "c"), "b"))).toBe("[a]x");
    expect(said(without(c, "cb"))).toBe("[a]x");
  });

  it("goes back from a new tab too, and from what took its place", () => {
    const blankOpen = opened(strip("a", "ab"), blank());
    expect(said(without(blankOpen, "+"))).toBe("[a]b");
    expect(said(without(opened(blankOpen, tab("c")), "c"))).toBe("[a]b");
    expect(said(without(opened(strip("a", "ab+"), blank()), "+"))).toBe("[a]b");
  });

  it("does not go back once the person went elsewhere", () => {
    const away = wentTo(wentTo(opened(strip("a", "ax"), tab("b")), "x"), "b");
    expect(said(without(away, "b"))).toBe("a[x]");
  });

  it("leaves the open tab open when another goes", () => {
    expect(said(without(strip("a", "ab"), "b"))).toBe("[a]");
  });

  it("leaves a new tab when the last one goes, and is the same strip when none does", () => {
    expect(said(without(strip("a", "a"), "a"))).toBe("[+]");
    const held = strip("a", "a");
    expect(without(held, "")).toBe(held);
  });
});

describe("closes", () => {
  const picked = (key: string, closing: Closing) => {
    const held = strip("a", "abcd");
    return held.tabs.filter(closes(held, key, closing)).map((one) => one.key).join("");
  };

  it("is the tab, the others, or those after it", () => {
    expect(picked("b", "it")).toBe("b");
    expect(picked("b", "others")).toBe("acd");
    expect(picked("b", "after")).toBe("cd");
    expect(picked("d", "after")).toBe("");
  });
});

describe("reopened", () => {
  const shutIn = (held: Sides<T>, side: TabSide, keys: string) => shut(held, side, (one) => keys.includes(one.key), blank);

  it("brings back the last closed where it was, as the open one, and then the one before", () => {
    const two = shutIn(shutIn(sides(strip("a", "abcd")), "middle", "b"), "middle", "d");
    expect(both(two)).toBe("[a]c | [+]");
    expect(both(reopened(two))).toBe("ac[d] | [+]");
    expect(both(reopened(reopened(two)))).toBe("a[b]cd | [+]");
    const all = reopened(reopened(two));
    expect(reopened(all)).toBe(all);
  });

  it("brings back several that closed at once, each in its place", () => {
    let held = shutIn(sides(strip("c", "abcde")), "middle", "abde");
    expect(both(held)).toBe("[c] | [+]");
    for (let i = 0; i < 4; i++) held = reopened(held);
    expect(both(held)).toBe("[a]bcde | [+]");
  });

  it("goes to its own side, in the place of the new tab it left", () => {
    expect(both(reopened(shutIn(sides(strip("a", "a"), strip("x", "x")), "right", "x")))).toBe("[a] | [x]");
  });

  it("goes to the end when its place is gone", () => {
    const held = shutIn(sides(strip("a", "abcd")), "middle", "d");
    expect(both(reopened({ ...held, middle: strip("a", "a") }))).toBe("a[d] | [+]");
  });

  it("passes over one that is open again, on either side", () => {
    const held = shutIn(shutIn(sides(strip("a", "abc")), "middle", "b"), "middle", "c");
    expect(both(reopened({ ...held, right: strip("c", "c") }))).toBe("a[b] | [c]");
  });

  it("does not remember new tabs, and forgets past 25", () => {
    const held = shutIn(sides(strip("+", "a+")), "middle", "+");
    expect(reopened(held)).toBe(held);
    let many = sides(strip("a", "a"));
    for (let i = 0; i < 30; i++) many = shutIn({ ...many, middle: opened(many.middle, tab("b")) }, "middle", "b");
    expect(many.reopen).toHaveLength(25);
  });
});

describe("moved", () => {
  it("orders a strip, and opens what it moved", () => {
    expect(both(moved(sides(strip("a", "abc")), "a", "middle", 2, blank))).toBe("bc[a] | [+]");
    expect(both(moved(sides(strip("a", "abc")), "c", "middle", 0, blank))).toBe("[c]ab | [+]");
  });

  it("goes to the other side, where it is the open tab, and leaves its own to the tab after it", () => {
    const held = sides(strip("b", "abc"), strip("x", "xy"));
    expect(both(moved(held, "b", "right", 1, blank))).toBe("a[c] | x[b]y");
    expect(both(moved(held, "x", "middle", Infinity, blank))).toBe("abc[x] | [y]");
  });

  it("takes the place of the other side's new tab when that is the open one, and leaves one where nothing stays", () => {
    expect(both(moved(sides(strip("a", "a")), "a", "right", 0, blank))).toBe("[+] | [a]");
    expect(both(moved(sides(strip("a", "ab"), strip("x", "+x")), "a", "right", 2, blank))).toBe("[b] | +x[a]");
  });

  it("does not move a new tab, nor one that is gone", () => {
    const held = sides(strip("+", "+a"), strip("x", "x"));
    expect(moved(held, "+", "right", 0, blank)).toBe(held);
    expect(moved(held, "z", "right", 0, blank)).toBe(held);
  });
});

describe("merged", () => {
  it("adds to each side only what neither had, and keeps the open tabs", () => {
    const from = sides(strip("c", "xc+"), strip("d", "bd"));
    expect(both(merged(sides(strip("a", "ab"), strip("x", "x")), from))).toBe("[a]bc | [x]d");
    expect(merged(undefined, from)).toBe(from);
  });
});

/** As a strip was kept, with whole keys. */
const kept = (active: string, ...keys: string[]) => ({ active, tabs: keys.map((key) => ({ key, kind: key.startsWith("new") ? "new" : "session" })) });

describe("oneNewTab", () => {
  it("keeps one of the new tabs a strip was left with, the open one if it was", () => {
    expect(oneNewTab({ w: kept("new:3", "new:1", "a", "new:2", "new:3") } as never)).toEqual({ w: kept("new", "a", "new") });
    expect(oneNewTab({ w: kept("a", "new:1", "a", "new:2") } as never)).toEqual({ w: kept("a", "new", "a") });
  });
});

it.each([{ key: "new-bot", kind: "new-bot" }, { key: "profile:b1", kind: "profile", sessionId: "b1" }])("a tab a bot was made or changed in goes, open or closed, and the rest stays: $kind", (bot) => {
  const a = { key: "a", kind: "session" };
  const sides = { middle: { tabs: [a, bot], active: bot.key, trail: ["a"] }, right: { tabs: [bot], active: bot.key }, reopen: [{ tab: bot, side: "middle", at: 0 }] };
  expect(withoutBotTabs({ w: sides } as never)).toMatchObject({ w: { middle: { tabs: [a], active: "a" }, right: kept("new", "new"), reopen: [] } });
});

describe("withRight", () => {
  it("keeps every tab of the middle as it was, and gives the right side a new one", () => {
    const middle = kept("b", "a", "b", "new");
    expect(withRight({ w: middle } as never)).toEqual({ w: { middle, right: kept("new", "new") } });
  });
});

it("says which tabs a workspace no longer has, and nothing of one that changed sides", () => {
  const gone: string[] = [];
  onTabClosed((workspaceId, key) => gone.push(`${workspaceId} ${key}`));
  const [a, b, c] = ["a", "b", "c"].map((id) => browserTab(id));
  const put = (middle: Tab[], right: Tab[]) => useTabs.setState({ strips: { w: { middle: { tabs: middle, active: "" }, right: { tabs: right, active: "" } } } });
  put([a!, b!], [c!]);
  gone.length = 0;
  put([a!], [c!, b!]);
  expect(gone).toEqual([]);
  put([a!], [b!]);
  useTabs.setState({ strips: {} });
  expect(gone).toEqual(["w browser:c", "w browser:a", "w browser:b"]);
});

it("says that a new tab gave its place to another, though the other side has its own", () => {
  useTabs.setState({ strips: {} });
  const gone: string[] = [];
  onTabClosed((_, key, side) => gone.push(`${side} ${key}`));
  openNewTab("w");
  openTerminal("w");
  expect(gone).toEqual(["middle new"]);
});

describe("the last tab of the right side", () => {
  const [a, b] = ["a", "b"].map((id) => browserTab(id));
  const none: Tab = { key: "new", kind: "new" };
  let heard = 0;
  onRightEmptied(() => heard++);
  const start = (right: Tab[], id = "w") => {
    frame.panel = true;
    heard = 0;
    useTabs.setState({ side: "right", strips: { [id]: { middle: { tabs: [none], active: "new" }, right: { tabs: right, active: right[0]!.key } } } });
  };

  it("closes the side, and leaves it a new tab", () => {
    start([a!]);
    closeTab("w", "right", a!.key);
    expect([frame.panel, heard]).toEqual([false, 1]);
    expect(useTabs.getState().strips.w!.right.tabs).toEqual([none]);
  });
  it("closes it when that tab is a new tab", () => {
    start([none]);
    closeTab("w", "right", "new");
    expect(frame.panel).toBe(false);
  });
  it("closes it when the tab is taken to the middle, or all go but none is left", () => {
    start([a!]);
    moveTab("w", a!.key, "middle");
    expect(frame.panel).toBe(false);
    start([a!, b!]);
    closeTab("w", "right", "none", "others");
    expect(frame.panel).toBe(false);
  });
  it("leaves it open with a tab left, for the middle, and for another workspace", () => {
    start([a!, b!]);
    closeTab("w", "right", a!.key);
    closeTab("w", "middle", "new");
    expect([frame.panel, heard]).toEqual([true, 0]);
    start([a!], "other");
    closeTab("other", "right", a!.key);
    expect(frame.panel).toBe(true);
  });
});
