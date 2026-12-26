import { describe, expect, it } from "vitest";
import type { Item } from "./item";
import { rank } from "./rank";

const item = (name: string, over: Partial<Item> = {}): Item => ({ key: name, lead: { icon: "message" }, name, does: { act: () => {} }, ...over });
const names = (query: string, items: Item[], most = 9) => rank(query, items, most).map(({ name, fact }) => (fact ? `${name} (${fact})` : name));

describe("rank", () => {
  it("puts a word that starts so first, however long its name is", () => {
    const long = "Compare the prices of every insurance in the report we made for the accountant";
    expect(names("report", [item("Repaint our front"), item(long)])).toEqual([long]);
    expect(names("re", [item("Docs preview"), item("Release checklist")])).toEqual(["Release checklist", "Docs preview"]);
  });

  it("takes letters scattered through a name only when nothing better answers", () => {
    const items = [item("Checkout"), item("Archive"), item("Release")];
    expect(names("re", items)).toEqual(["Release"]);
    expect(names("chekout", items)).toEqual(["Checkout"]);
    expect(names("relezze", items)).toEqual([]);
  });

  it("takes the first letters of its words", () => {
    expect(names("rech", [item("Pretty reaches"), item("Release checklist")])).toEqual(["Release checklist"]);
    expect(rank("rn", [item("Release notes")], 1)[0]!.marks).toEqual([0, 8]);
  });

  it("finds one of many alike by its workspace, but not all that a workspace has", () => {
    const items = [item("Manager", { fact: "Harbor" }), item("Manager", { fact: "Landing" }), item("Scribe", { fact: "Harbor" })];
    expect(names("manager har", items)).toEqual(["Manager (Harbor)"]);
    expect(rank("manager har", items, 1)[0]!.marks).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 10]);
    expect(names("harbor", items)).toEqual([]);
  });

  it("finds an action by its other words, after those with that name", () => {
    const items = [item("Use the Dark theme", { also: "appearance color mode" }), item("Color picker")];
    expect(names("color", items)).toEqual(["Color picker", "Use the Dark theme"]);
    expect(rank("appear", items, 1)[0]!.marks).toEqual([]);
    expect(names("ode", items)).toEqual([]);
  });

  it("between two alike, prefers this workspace's and then the one that moved last", () => {
    const items = [item("Notes", { at: 5, fact: "Harbor" }), item("Notes", { at: 9, fact: "Landing" }), item("Notes", { at: 1, here: true })];
    expect(names("notes", items)).toEqual(["Notes", "Notes (Landing)", "Notes (Harbor)"]);
  });

  it("does not mind accents or capitals", () => {
    expect(names("indice", [item("Índice general")])).toEqual(["Índice general"]);
    expect(names("ÍND", [item("Indice general")])).toEqual(["Indice general"]);
  });
});
