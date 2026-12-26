import { describe, expect, it } from "vitest";
import { addDraft, addressOf, isFrom, keyOf, placeOf, tidyPath, titleOf, type Draft } from "./newWorkspace";

const cloned = (url: string, key: string, name = "shop"): Draft => ({ source: { url }, found: { name, key, origin: "cloned" } });
const folder = (path: string, key: string | null = null, name = "notes"): Draft => ({
  source: { path },
  found: { name, key, origin: key ? "linked" : "folder" },
});

describe("adding a repository", () => {
  it("adds one the list does not have", () => {
    const added = addDraft([], cloned("https://github.com/acme/shop", "github.com/acme/shop"));
    expect("list" in added && added.list).toHaveLength(1);
  });

  it("refuses the same repository under another spelling of its address", () => {
    const list = [cloned("https://github.com/acme/shop.git", "github.com/acme/shop")];
    expect(addDraft(list, cloned("git@github.com:acme/shop.git", "github.com/acme/shop"))).toEqual({
      problem: "Already added as “shop”",
    });
  });

  it("refuses a folder whose remote is a repository already added", () => {
    const list = [cloned("https://github.com/acme/shop", "github.com/acme/shop")];
    expect(addDraft(list, folder("/Users/ana/shop", "github.com/acme/shop", "shop"))).toHaveProperty("problem");
  });

  it("refuses the same folder twice, with or without a trailing slash", () => {
    const list = [folder("/Users/ana/notes")];
    expect(addDraft(list, folder("/Users/ana/notes/"))).toHaveProperty("problem");
  });

  it("takes two different folders with no remote, even with the same name", () => {
    const list = [folder("/Users/ana/notes")];
    const added = addDraft(list, folder("/Users/ana/old/notes"));
    expect("list" in added && added.list).toHaveLength(2);
  });
});

describe("how it reads", () => {
  it("says an address without its scheme, user or .git", () => {
    expect(addressOf("https://github.com/acme/shop.git")).toBe("github.com/acme/shop");
    expect(addressOf("git@github.com:acme/shop.git")).toBe("github.com/acme/shop");
    expect(addressOf("ssh://git@gitlab.com/team/app")).toBe("gitlab.com/team/app");
    expect(addressOf("https://user:token@github.com/acme/shop/")).toBe("github.com/acme/shop");
    expect(addressOf("file:///tmp/remotes/shop.git")).toBe("/tmp/remotes/shop");
  });

  it("has one key for every spelling", () => {
    expect(keyOf("https://github.com/Acme/Shop.git")).toBe("github.com/acme/shop");
    expect(keyOf("git@github.com:acme/shop.git")).toBe("github.com/acme/shop");
  });

  it("calls a repository and a folder by their name alone", () => {
    expect(titleOf(cloned("git@github.com:acme/shop.git", "github.com/acme/shop"))).toBe("shop");
    expect(titleOf(cloned("file:///tmp/remotes/shop.git", "/tmp/remotes/shop"))).toBe("shop");
    expect(titleOf(folder("/Users/ana/notes"))).toBe("notes");
  });

  it("says where it is, from the home it is in", () => {
    expect(placeOf(folder("/Users/ana/work/notes/"), "/Users/ana")).toBe("~/work");
    expect(placeOf(folder("/notes"), "/Users/ana")).toBe("/");
    expect(placeOf(cloned("https://github.com/acme/shop.git", "k"), null)).toBe("github.com/acme/shop");
    expect(tidyPath("/Users/anabel/notes", "/Users/ana")).toBe("/Users/anabel/notes");
  });

  it("knows one it has by its address or its folder", () => {
    const linked = folder("/Users/ana/shop", "github.com/acme/shop", "shop");
    expect(isFrom(linked, { url: "https://github.com/Acme/Shop" })).toBe(true);
    expect(isFrom(linked, { path: "/Users/ana/shop/" })).toBe(true);
    expect(isFrom(linked, { path: "/Users/ana" })).toBe(false);
  });
});
