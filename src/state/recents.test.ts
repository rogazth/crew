import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) },
  });
  return {
    kept,
    rows: {} as Record<string, object>,
    renamed: {} as Record<string, string>,
    gone: [] as ((ids: ReadonlySet<string>) => void)[],
    whole: [] as ((workspaceId: string, ids: ReadonlySet<string>) => void)[],
  };
});
vi.mock("./sessions", () => ({
  useSessions: { getState: () => ({ rows: fake.rows }) },
  onSessionsGone: (listener: (typeof fake.gone)[0]) => fake.gone.push(listener),
  onSessionsWhole: (listener: (typeof fake.whole)[0]) => fake.whole.push(listener),
}));
vi.mock("./frame", () => ({ useFrame: { getState: () => ({ panel: true, panelOver: true }) }, togglePanel: () => {} }));
vi.mock("../lib/media", () => ({ matches: () => false, TIGHT: "", PHONE: "" }));
vi.mock("./workspaces", () => ({ useWorkspaces: { getState: () => ({ activeId: null }) } }));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({ newIdOf: (id: string) => fake.renamed[id] ?? null }));

const { closeTab, moveTab, openNewTab, openPlace, openSession, selectTab, useTabs } = await import("./tabs");
const { recentKey, startRecents, useRecents } = await import("./recents");
startRecents();

const listed = (workspaceId = "w") => (useRecents.getState().lists[workspaceId] ?? []).map((one) => recentKey(one).replace("session:", "")).join(" ");
const close = (id: string, side: "middle" | "right" = "middle") => closeTab("w", side, `session:${id}`);

beforeEach(() => {
  useTabs.setState({ strips: {}, side: "middle" });
  useRecents.setState({ lists: {} });
  fake.rows = Object.fromEntries([..."abcdef"].map((id) => [id, {}]));
  fake.renamed = {};
});

describe("what was opened last", () => {
  it("comes first, from either side, each once, and a new tab is not one", () => {
    openSession("w", "a");
    openPlace("w", "library", "right");
    openNewTab("w", "right");
    openSession("w", "b", "right");
    expect(listed()).toBe("b place:library a");
    selectTab("w", "right", "place:library");
    expect(listed()).toBe("place:library b a");
  });

  it("is not what shows because another tab closed or went to the other side", () => {
    for (const id of "abc") openSession("w", id);
    close("c");
    close("b");
    expect(listed()).toBe("c b a");
    openSession("w", "d");
    moveTab("w", "session:d", "right");
    close("d", "right");
    expect(listed()).toBe("d c b a");
  });

  it("has a tab that was open before anything was remembered, once it closes", () => {
    for (const id of "ab") openSession("w", id);
    useRecents.setState({ lists: {} });
    close("a");
    expect(listed()).toBe("a");
  });

  it("is each workspace's own, and no more than 30", () => {
    openSession("w", "a");
    openSession("v", "b");
    expect([listed(), listed("v")]).toEqual(["a", "b"]);
    for (let at = 0; at < 40; at++) openSession("w", `n${at}`);
    expect(listed().split(" ")).toHaveLength(30);
    expect(listed().startsWith("n39 n38")).toBe(true);
  });

  it("is there after a reload", () => {
    openSession("w", "a");
    expect(JSON.parse(fake.kept.get("crew:recents")!)).toMatchObject({ state: { lists: { w: [{ kind: "session", id: "a" }] } } });
  });
});

describe("what no longer is", () => {
  it("leaves with its chat, and its tab closing does not bring it back", () => {
    for (const id of "ab") openSession("w", id);
    delete fake.rows.a;
    for (const listener of fake.gone) listener(new Set(["a"]));
    close("a");
    expect(listed()).toBe("b");
  });

  it("leaves when the machines have said every chat there is, and the places stay", () => {
    openSession("w", "a");
    openPlace("w", "library");
    openSession("w", "b");
    for (const listener of fake.whole) listener("w", new Set(["b"]));
    expect(listed()).toBe("b place:library");
  });
});

it("goes with its workspace to its new id", () => {
  openSession("w", "a");
  openSession("v", "b");
  fake.renamed = { w: "v" };
  useTabs.setState(({ strips: { w: _, ...strips } }) => ({ strips }));
  expect(listed("v")).toBe("b a");
  expect(useRecents.getState().lists.w).toBeUndefined();
});
