import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./sessions", () => ({ onSessionsGone: () => {}, onSessionsWhole: () => {} }));
vi.mock("./frame", () => ({ useFrame: { getState: () => ({ panel: true, panelOver: true }) }, togglePanel: () => {} }));
vi.mock("../lib/media", () => ({ matches: () => false, TIGHT: "", PHONE: "" }));
vi.mock("./workspaces", () => ({ useWorkspaces: { getState: () => ({ activeId: null }) } }));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({ newIdOf: () => null }));
vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => {} } });

const { closeTab, moveTab, openPlace, openSession, reopenTab, selectTab, stripOf, useTabs } = await import("./tabs");
const { askToUndo, discardEdit, dropEdit, goBack, goInside, NEW, savedInside, startSubviews, stayInside, subviewOf, typeInside, useSubviews } = await import("./subviews");
startSubviews();

const view = () => subviewOf(useSubviews.getState(), "w", "routines");
const base = { name: "Morning summary", prompt: "Read" };
const type = (typed: Partial<typeof base>) => typeInside("w", "routines", base, typed);

beforeEach(() => {
  useSubviews.setState({}, true);
  useTabs.setState({ strips: {}, side: "middle" });
  goInside("w", "routines", "a");
});

describe("what is typed", () => {
  it("is asked about on the way back, and stays if the person does", () => {
    type({ name: "Evening" });
    goBack("w", "routines");
    expect(view()).toMatchObject({ id: "a", asking: "back" });
    stayInside("w", "routines");
    expect(view()).toMatchObject({ id: "a", asking: null, edit: { was: base, now: { ...base, name: "Evening" } } });
    goBack("w", "routines");
    discardEdit("w", "routines");
    expect(view()).toEqual({ id: null, visit: 0, edit: null, asking: null, from: "a", start: null, within: null });
  });

  it("is nothing once it is back as it was", () => {
    type({ name: "Evening" });
    type({ name: base.name });
    goBack("w", "routines");
    expect(view().id).toBeNull();
  });

  it("goes with Cancel once asked, and what is open stays", () => {
    type({ name: "Evening" });
    askToUndo("w", "routines");
    expect(view()).toMatchObject({ id: "a", asking: "stay", edit: { was: base } });
    discardEdit("w", "routines");
    expect(view()).toMatchObject({ id: "a", edit: null, asking: null });
  });

  it("stays if it was typed while the rest was being saved", () => {
    type({ name: "Evening" });
    const sent = view().edit!.now;
    type({ prompt: "Read it all" });
    savedInside("w", "routines", view().visit, "a", sent);
    expect(view().edit).toEqual({ was: sent, now: { name: "Evening", prompt: "Read it all" } });
    savedInside("w", "routines", view().visit, "a", view().edit!.now);
    expect(view().edit).toBeNull();
  });
});

describe("a draft", () => {
  it("is not taken over by the one before it, made late", () => {
    goInside("w", "routines", NEW);
    type({ name: "First" });
    const { visit, edit } = view();
    goBack("w", "routines");
    discardEdit("w", "routines");
    goInside("w", "routines", NEW);
    type({ name: "Second" });
    savedInside("w", "routines", visit, "made", edit!.now);
    expect(view()).toMatchObject({ id: NEW, edit: { now: { name: "Second" } } });
    savedInside("w", "routines", view().visit, "made", view().edit!.now);
    expect(view()).toMatchObject({ id: "made", edit: null });
  });
});

describe("closing the place's tab", () => {
  const KEY = "place:routines";
  const strip = (side: "middle" | "right" = "middle") => stripOf(useTabs.getState(), "w", side).tabs.map(({ key }) => key);
  beforeEach(() => {
    openSession("w", "chat");
    openPlace("w", "routines");
  });

  it.each([
    ["it", () => closeTab("w", "middle", KEY)],
    ["the others", () => closeTab("w", "middle", "session:chat", "others")],
    ["those after another", () => closeTab("w", "middle", "session:chat", "after")],
    ["it on the other side", () => (moveTab("w", KEY, "right"), closeTab("w", "right", KEY))],
  ])("forgets what was open: %s", (_, close) => {
    close();
    expect(view()).toMatchObject({ id: null, from: null, start: null });
    reopenTab("w");
    expect(view().id).toBeNull();
  });

  it("is not going to another tab, to the other side or to another workspace", () => {
    selectTab("w", "middle", "session:chat");
    moveTab("w", KEY, "right");
    openPlace("other", "routines");
    closeTab("other", "middle", KEY);
    expect(view().id).toBe("a");
  });

  it("asks first with something typed, in its own page, and Keep editing leaves it as it was", () => {
    type({ name: "Evening" });
    selectTab("w", "middle", "session:chat");
    closeTab("w", "middle", KEY);
    expect(view()).toMatchObject({ id: "a", asking: "close" });
    expect(stripOf(useTabs.getState(), "w", "middle").active).toBe(KEY);
    stayInside("w", "routines");
    expect(view()).toMatchObject({ id: "a", asking: null, edit: { now: { name: "Evening" } } });
    expect(strip()).toEqual(["session:chat", KEY]);
  });

  it("goes once it is discarded, and also when it is closed again while it asks", () => {
    for (const goOn of [() => discardEdit("w", "routines"), () => closeTab("w", "middle", KEY)]) {
      openPlace("w", "routines");
      goInside("w", "routines", NEW);
      type({ name: "Evening" });
      closeTab("w", "middle", KEY);
      goOn();
      expect(strip()).toEqual(["session:chat"]);
      expect(view()).toMatchObject({ id: null, edit: null, asking: null });
    }
  });

  it("with others, those that can go do, and it stays asking", () => {
    openSession("w", "second");
    type({ name: "Evening" });
    closeTab("w", "middle", "session:chat", "others");
    expect(strip()).toEqual(["session:chat", KEY]);
    expect(view().asking).toBe("close");
    // Not answered, it is no yes to closing the others again.
    closeTab("w", "middle", "session:chat", "others");
    expect(strip()).toEqual(["session:chat", KEY]);
  });

  it("asks nothing about what is no more", () => {
    type({ name: "Evening" });
    dropEdit("w", "routines");
    closeTab("w", "middle", KEY);
    expect(strip()).toEqual(["session:chat"]);
  });
});
