import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ kept: new Map<string, object>(), full: false }));
vi.mock("./sessions", () => ({ onSessionsGone: () => {}, onSessionsWhole: () => {} }));
vi.mock("./frame", () => ({ useFrame: { getState: () => ({ panel: true, panelOver: true }) }, togglePanel: () => {} }));
vi.mock("../lib/media", () => ({ matches: () => false, TIGHT: "", PHONE: "" }));
vi.mock("./workspaces", () => ({ useWorkspaces: { getState: () => ({ list: [{ id: "a" }, { id: "b" }], activeId: "a" }) } }));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({ newIdOf: () => null }));
vi.mock("./fileWritten", () => ({ written: { keys: async () => [...fake.kept.keys()], get: async (key: string) => fake.kept.get(key), drop: async (key: string) => void fake.kept.delete(key) } }));
vi.stubGlobal("document", { activeElement: null });
vi.stubGlobal("window", {
  localStorage: {
    getItem: () => null,
    setItem: () => {
      if (fake.full) throw new DOMException("full", "QuotaExceededError");
    },
  },
});

const place = (name: string) => ({ envId: "local", path: `/w/${name}` });
const keyOf = (name: string) => `local:/w/${name}`;
fake.kept.set(keyOf("lost"), { at: place("lost") });

const { closeTab, fileTab, openTab, reopenTab, selectTab, sidesOf, useTabs } = await import("./tabs");
const { closeWorkspaceTabs, isAsking, isUnsaved, onFileClosed, setUnsaved, startFileEdits, stopAskingFiles, typedIn, unsavedOnlyIn, useFileEdits } = await import("./fileEdits");
startFileEdits();
const gone: string[] = [];
onFileClosed((key) => gone.push(key));

const open = (name: string, { workspace = "a", passing = false } = {}) => openTab(workspace, fileTab(place(name), passing), "right");
const write = (name: string) => {
  fake.kept.set(keyOf(name), {});
  setUnsaved(keyOf(name), true);
};
const close = (name: string, closing?: "others" | "after", workspace = "a") => closeTab(workspace, "right", `file:${keyOf(name)}`, closing);
const right = (workspace = "a") => sidesOf(useTabs.getState(), workspace).right;
const names = (workspace?: string) => right(workspace).tabs.map(({ key }) => key.split("/").at(-1));
const front = () => right().active.split("/").at(-1);
const asks = (name: string, workspace = "a") => isAsking(useFileEdits.getState(), workspace, keyOf(name));

it("what an earlier window left written, and has no tab, gets one that stays", async () => {
  await vi.waitFor(() => expect(names()).toContain("lost"));
  expect(isUnsaved(keyOf("lost"))).toBe(true);
  expect(right().tabs.find(({ key }) => key.endsWith("lost"))).not.toHaveProperty("passing", true);
});

describe("closing files with something unsaved", () => {
  beforeEach(() => {
    fake.full = false;
    fake.kept.clear();
    useTabs.setState({ strips: {}, side: "middle" });
    useFileEdits.setState({ unsaved: {}, asking: null });
    gone.length = 0;
  });

  it("asks about each one that others would close, one after another", async () => {
    for (const name of ["one", "two", "clean", "here"]) open(name);
    write("one");
    write("two");
    close("here", "others");
    expect(names()).toEqual(["one", "two", "here"]);
    expect([front(), asks("one"), asks("two")]).toEqual(["one", true, true]);
    close("one");
    expect([names(), front(), asks("two")]).toEqual([["two", "here"], "two", true]);
    close("two");
    expect(names()).toEqual(["here"]);
    await vi.waitFor(() => expect(fake.kept.size).toBe(0));
  });

  it("does not take an unanswered question for a yes to something else", () => {
    for (const name of ["one", "two", "here"]) open(name);
    write("one");
    write("two");
    close("here", "others");
    stopAskingFiles();
    expect(asks("two")).toBe(false);
    selectTab("a", "right", `file:${keyOf("one")}`);
    close("one");
    // Asked, and not answered.
    for (let time = 0; time < 2; time += 1) {
      selectTab("a", "right", `file:${keyOf("here")}`);
      close("here", "others");
      expect(names()).toEqual(["one", "two", "here"]);
    }
    // Closed from the strip, with its question out of sight.
    selectTab("a", "right", `file:${keyOf("here")}`);
    close("one");
    expect([names(), front(), asks("one")]).toEqual([["one", "two", "here"], "one", true]);
  });

  it("asks again when more was written since", () => {
    open("one");
    write("one");
    close("one");
    typedIn(keyOf("one"));
    expect(asks("one")).toBe(false);
    close("one");
    expect(names()).toEqual(["one"]);
    close("one");
    expect(names()).toEqual(["new"]);
    expect(gone).toEqual([keyOf("one")]);
  });

  it("closes without a word one that another workspace has, where it no longer passes", () => {
    open("one");
    open("one", { workspace: "b", passing: true });
    write("one");
    close("one");
    expect(names()).toEqual(["new"]);
    open("two", { workspace: "b", passing: true });
    expect(names("b")).toContain("one");
    expect(isUnsaved(keyOf("one"))).toBe(true);
    // Opened to look at, or again, it stays as well.
    open("one", { passing: true });
    open("three", { passing: true });
    expect(names()).toEqual(["one", "three"]);
    reopenTab("a");
    // The question of a workspace is not another's.
    close("one", undefined, "b");
    expect(asks("one", "b")).toBe(false);
    close("one");
    expect([asks("one"), asks("one", "b")]).toEqual([true, false]);
  });

  it("does not count a workspace that is no more as another that has it", () => {
    open("one", { workspace: "deleted" });
    open("one");
    write("one");
    close("one");
    expect(asks("one")).toBe(true);
    close("one");
    expect(isUnsaved(keyOf("one"))).toBe(false);
  });

  it("goes with its workspace only when it was named", async () => {
    for (const name of ["one", "two", "both"]) open(name);
    open("both", { workspace: "b" });
    write("one");
    write("both");
    const named = unsavedOnlyIn("a");
    expect(named).toEqual([keyOf("one")]);
    write("two");
    closeWorkspaceTabs("a", named);
    await vi.waitFor(() => expect([...fake.kept.keys()]).toEqual([keyOf("both"), keyOf("two")]));
    expect(isUnsaved(keyOf("two"))).toBe(true);
  });

  it("goes on when this window has no room to keep its tabs", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fake.full = true;
    expect(() => open("one")).not.toThrow();
    expect(() => write("one")).not.toThrow();
    expect([names(), isUnsaved(keyOf("one"))]).toEqual([["one"], true]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
