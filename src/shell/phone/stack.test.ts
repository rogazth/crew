import { describe, expect, it } from "vitest";
import type { Tab } from "../../state/tabs";
import { fateOf, LIST, moveTo, nameOf, same, tookPlace, type Screen, type Step } from "./stack";

const page = (key: string, inside: string | null = null, workspaceId = "w"): Screen => ({ on: "page", workspaceId, tab: { key } as Tab, inside: inside === null ? null : { id: inside, within: null } });
const settings = (section: string | null, inside: string | null = null, workspace: string | null = null, path: string[] = []): Screen => ({ on: "settings", workspace, section, inside, path, errand: null });
const way = (...screens: Screen[]): Step[] => screens.map((screen, at) => ({ screen, at }));

describe("a screen", () => {
  it("is told by what it is of, and by what is open in it", () => {
    expect(same(LIST, { on: "list" })).toBe(true);
    expect(same(page("place:services"), page("place:services", "a"))).toBe(false);
    expect(same(page("place:services", "a"), page("place:services", "a"))).toBe(true);
    expect(same(page("place:services"), page("place:services", null, "other"))).toBe(false);
    expect(same(settings("machines"), settings("machines", "here"))).toBe(false);
    expect(same(LIST, settings(null))).toBe(false);
    expect(same(settings("machines"), settings("machines", null, "w"))).toBe(false);
    expect(same(settings("context", "repository", "w"), settings("context", "repository", "w", ["accounts"]))).toBe(false);
  });
  it("is the same one under the name it goes by since", () => {
    expect(same(page("new"), page("session:a"), (key) => (key === "new" ? "session:a" : key))).toBe(true);
  });
});

describe("the way", () => {
  it("has what is opened over what it was opened from", () => {
    expect(moveTo(way(LIST), page("session:a"), "stays")).toEqual({ to: "on" });
    expect(moveTo(way(LIST, page("session:a")), settings("connectors"), "stays")).toEqual({ to: "on" });
    expect(moveTo(way(LIST, page("place:services")), page("place:services", "a"), "stays")).toEqual({ to: "on" });
  });
  it("does not move for what is on screen already", () => {
    expect(moveTo(way(LIST, page("session:a")), page("session:a"), "stays")).toBeNull();
  });
  it("goes back to what is right under, whoever asks for it", () => {
    expect(moveTo(way(LIST, page("session:a"), page("files")), page("session:a"), "stays")).toEqual({ to: "back", step: 1 });
  });
  it("has the list under everything", () => {
    expect(moveTo(way(LIST, page("place:library"), page("place:library", "f"), page("files")), LIST, "stays")).toEqual({ to: "back", step: 0 });
  });
  it("goes back from what is no more", () => {
    expect(moveTo(way(LIST, page("place:services"), page("place:services", "a")), page("place:services"), "gone")).toEqual({ to: "back", step: 1 });
  });
  it("leaves the settings whole, however far in", () => {
    expect(moveTo(way(LIST, page("session:a"), settings("machines"), settings("machines", "here")), page("session:a"), "gone")).toEqual({ to: "back", step: 1 });
  });
  it("goes to the app's settings from a workspace's, and back to them from however far in", () => {
    const from = way(LIST, settings(null, null, "w"), settings("connectors", null, "w"));
    expect(moveTo(from, settings("connectors"), "stays")).toEqual({ to: "on" });
    expect(moveTo([...from, ...way(settings("connectors"), settings("connectors", "notes"))], settings("connectors", null, "w"), "stays")).toEqual({ to: "back", step: 2 });
  });
  it("goes back to the start of what was open in a section, from any step of it", () => {
    const inside = (...path: string[]) => settings("context", "repository", "w", path);
    expect(moveTo(way(LIST, settings("context", null, "w"), inside(), inside("accounts"), inside("accounts", "another")), inside(), "gone")).toEqual({ to: "back", step: 2 });
  });
  it("puts what something became in its place", () => {
    expect(moveTo(way(LIST, page("place:services", "new")), page("place:services", "a"), "became")).toEqual({ to: "place" });
    expect(moveTo(way(LIST, page("new")), page("files"), "became")).toEqual({ to: "place" });
  });
  it("has only the list under what a notice opened, whatever was open", () => {
    for (const open of [way(LIST, page("place:services")), way(LIST, page("session:b")), way(LIST, page("place:services"), page("place:services", "a")), way(LIST, settings(null), settings("machines"))])
      expect(moveTo(open, page("session:a"), "apart")).toEqual({ to: "first" });
    expect(moveTo(way(LIST), page("session:a"), "apart")).toEqual({ to: "on" });
  });
  it("lets go of what the chat of a notice was opened from, when it is on screen already", () => {
    expect(moveTo(way(LIST, page("place:services"), page("session:a")), page("session:a"), "apart")).toEqual({ to: "first" });
    expect(moveTo(way(LIST, page("session:a")), page("session:a"), "apart")).toBeNull();
    expect(moveTo(way(LIST, page("session:a"), page("place:services")), page("session:a"), "apart")).toEqual({ to: "first" });
  });
  it("goes back when what a new tab became is already the screen under it", () => {
    expect(moveTo(way(LIST, page("files"), page("new")), page("files"), "became")).toEqual({ to: "back", step: 1 });
  });
});

describe("a tab", () => {
  const tabs = (...keys: string[]) => keys.map((key) => ({ key }));
  it("stays, became another, or is gone", () => {
    expect(fateOf("a", tabs("a", "b"), tabs("b", "a"))).toEqual({ fate: "stays" });
    expect(fateOf("a", tabs("a", "b"), tabs("c", "b"))).toEqual({ fate: "became", as: "c" });
    expect(fateOf("a", tabs("a", "b"), tabs("b"))).toEqual({ fate: "gone" });
  });
  it("is gone when only a new one is left", () => {
    expect(fateOf("a", tabs("a"), tabs("new"))).toEqual({ fate: "gone" });
  });
  it("names a new tab for the files, page or terminal that were already open and took its place", () => {
    const before = [
      { key: "files", kind: "files" },
      { key: "terminal:old", kind: "terminal" },
      { key: "new", kind: "new" },
    ];
    const now = [
      { key: "terminal:old", kind: "terminal" },
      { key: "files", kind: "files" },
    ];
    expect(nameOf("new", before, now, "files")).toBe("files");
    expect(nameOf("terminal:old", before, now, "files")).toBeNull();
    expect(tookPlace("new", "files", false)).toBe(true);
    expect(tookPlace("new", "session", false)).toBe(false);
    expect(tookPlace("new", "files", true)).toBe(false);
  });
});
