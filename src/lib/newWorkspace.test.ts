import { describe, expect, it } from "vitest";
import type { WorkspaceRepo } from "./protocol";
import {
  addDraft,
  addressOf,
  copiedFrom,
  draftDetail,
  INTERRUPTED,
  isCopy,
  nameProblem,
  outsideOf,
  problemDetail,
  problemText,
  removeHint,
  repoDetail,
  savedAs,
  STALLED,
  stateOf,
  type Draft,
} from "./newWorkspace";

const cloned = (url: string, key: string, name = "shop"): Draft => ({ source: { url }, found: { name, key, origin: "cloned" } });
const folder = (path: string, key: string | null = null, name = "notes"): Draft => ({
  source: { path },
  found: { name, key, origin: "imported" },
});
const repo = (over: Partial<WorkspaceRepo>): WorkspaceRepo => ({
  key: "github.com/acme/shop",
  also: [],
  name: "shop",
  path: "/Users/ana/Crew/workspaces/tienda/repos/shop",
  origin: "cloned",
  state: "ready",
  url: "git@github.com:acme/shop.git",
  error: null,
  ...over,
});

describe("the name step", () => {
  it("needs a name that is more than spaces", () => {
    expect(nameProblem("")).toBe("Give the workspace a name");
    expect(nameProblem("   ")).toBe("Give the workspace a name");
    expect(nameProblem("Tienda")).toBeNull();
  });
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

  it("refuses a folder whose remote is a repository already copied", () => {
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

describe("how a repository reads", () => {
  it("says an address without its scheme, user or .git", () => {
    expect(addressOf("https://github.com/acme/shop.git")).toBe("github.com/acme/shop");
    expect(addressOf("git@github.com:acme/shop.git")).toBe("github.com/acme/shop");
    expect(addressOf("ssh://git@gitlab.com/team/app")).toBe("gitlab.com/team/app");
    expect(addressOf("https://user:token@github.com/acme/shop/")).toBe("github.com/acme/shop");
    expect(addressOf("file:///tmp/remotes/shop.git")).toBe("/tmp/remotes/shop");
  });

  it("says where a draft comes from: an address, or the folder it is copied from", () => {
    expect(draftDetail(cloned("git@github.com:acme/shop.git", "github.com/acme/shop"))).toEqual({ lead: "From GitHub, acme", path: null });
    expect(draftDetail(folder("/tmp/notes"))).toEqual({ lead: "Copied from", path: "/tmp/notes" });
  });

  it("says the same for a repository the workspace has, and where one from before still is", () => {
    expect(repoDetail(repo({}))).toEqual({ lead: "From GitHub, acme", path: null });
    expect(repoDetail(repo({ origin: "imported", url: "/Users/ana/notes" }))).toEqual({ lead: "Copied from", path: "/Users/ana/notes" });
    expect(repoDetail(repo({ origin: "linked", url: null, path: "/tmp/shop" }))).toEqual({ lead: "Stays in", path: "/tmp/shop" });
  });

  it("counts a copy from an address or a folder as inside, and a link from before as outside", () => {
    expect(isCopy(repo({ origin: "cloned" }))).toBe(true);
    expect(isCopy(repo({ origin: "imported" }))).toBe(true);
    for (const origin of ["linked", "local", "folder"]) expect(isCopy(repo({ origin }))).toBe(false);
  });

  it("tells two repositories with the same name apart by where they come from", () => {
    expect(copiedFrom("https://github.com/acme/shop")).toBe("From GitHub, acme");
    expect(copiedFrom("git@gitlab.com:other-team/shop.git")).toBe("From GitLab, other-team");
    expect(copiedFrom("https://git.example.com:8443/team/shop")).toBe("From git.example.com, team");
    expect(copiedFrom("https://example.com/shop")).toBe("From example.com");
    expect(copiedFrom("file:///Users/ana/remotes/shop.git")).toBe("Copied from a folder on this Mac");
    expect(copiedFrom("/Users/ana/remotes/shop")).toBe("Copied from a folder on this Mac");
  });

  it("says the name each repository is saved under, as crewd previewed it", () => {
    expect(savedAs(cloned("https://github.com/acme/shop", "github.com/acme/shop"), "shop-2")).toEqual({ lead: "Saved as", name: "shop-2" });
    expect(savedAs(folder("/tmp/shop"), "shop-3")).toEqual({ lead: "Saved as", name: "shop-3" });
    expect(savedAs(folder("/tmp/shop"), null)).toBeNull();
  });

  it("names each state in a word, with a tone", () => {
    expect(stateOf(repo({ state: "ready" }))).toEqual({ label: "Ready", tone: "ok" });
    expect(stateOf(repo({ state: "cloning" }))).toEqual({ label: "Copying…", tone: "busy" });
    expect(stateOf(repo({ state: "no-access" }))).toEqual({ label: "Couldn’t copy", tone: "problem" });
    expect(stateOf(repo({ state: "missing", origin: "linked" }))).toEqual({ label: "Folder not found", tone: "problem" });
    expect(stateOf(repo({ state: "missing", origin: "cloned", error: "other-repository" }))).toEqual({ label: "Folder changed", tone: "problem" });
    expect(stateOf(repo({ state: "overlap", origin: "linked" }))).toEqual({ label: "Not linked", tone: "ok" });
    expect(stateOf(repo({ state: "ready", origin: "linked" }))).toEqual({ label: "Linked", tone: "ok" });
    expect(stateOf(repo({ state: "ready", origin: "local", error: INTERRUPTED }))).toEqual({ label: "Not brought in", tone: "problem" });
  });

  it("explains a failed copy without git's words when a plainer one fits", () => {
    expect(problemText(repo({ state: "ready" }))).toBeNull();
    expect(problemText(repo({ state: "ready", error: "kept-credentials" }))).toMatch(/still saved in its copy/);
    expect(problemText(repo({ state: "no-access", error: "The copy was interrupted" }))).toBe("Crew closed before the copy finished.");
    expect(problemText(repo({ state: "no-access", error: STALLED }))).toMatch(/stopped moving/);
    expect(problemText(repo({ state: "no-access", error: "fatal: could not read Username for 'https://github.com'" }))).toMatch(/have access/);
    expect(problemText(repo({ state: "no-access", error: "fatal: Could not resolve host: github.com" }))).toMatch(/connection/);
    expect(problemText(repo({ state: "no-access", error: "something odd" }))).toBe("Crew couldn’t copy it. Check the address and try again.");
    const ssh = "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.";
    expect(problemText(repo({ state: "no-access", error: ssh }))).toMatch(/have access/);
    expect(problemText(repo({ state: "no-access", error: "warning: odd\nfatal: repository '/x' does not exist\nmore advice" }))).toMatch(/couldn’t copy it/);
    expect(problemText(repo({ state: "missing", origin: "linked" }))).toMatch(/Put it back/);
    expect(problemText(repo({ state: "missing", origin: "cloned" }))).toMatch(/Copy it again/);
    expect(problemText(repo({ state: "missing", origin: "cloned", error: "other-repository" }))).toMatch(/Another repository is in its folder/);
    expect(problemText(repo({ state: "overlap", origin: "linked", error: "holds" }))).toMatch(/folder is inside it/);
    expect(problemText(repo({ state: "overlap", origin: "linked", error: "inside" }))).toMatch(/already inside this workspace’s folder/);
  });

  it("explains a folder's copy that failed, and that a link from before keeps working", () => {
    const imported = (error: string) => problemText(repo({ state: "no-access", origin: "imported", error }));
    expect(imported("The folder it comes from isn’t there anymore: /Users/ana/notes")).toMatch(/Put it back/);
    expect(imported("Something else is already in /x/repos/notes")).toMatch(/Something else has its name/);
    expect(imported("No space left on device (os error 28)")).toMatch(/enough space/);
    expect(imported("Permission denied (os error 13)")).toMatch(/can’t read some/);
    const part = "This repository was downloaded only in part, and Crew couldn’t get what it’s missing from where it came from. fatal: unable to access: Permission denied";
    expect(imported(part)).toMatch(/add it by its address/);
    expect(imported("This folder keeps its history in another one, and nothing in it has been committed yet.")).toMatch(/Commit something in it/);
    expect(imported("odd")).toBe("Crew couldn’t copy the folder. Try again.");
    expect(problemText(repo({ state: "ready", origin: "linked", error: INTERRUPTED }))).toBe("Crew closed before its copy finished. It’s still linked where it was.");
    expect(problemText(repo({ state: "ready", origin: "linked", error: "No space left on device" }))).toMatch(/enough space.*still linked/);
    expect(problemText(repo({ state: "ready", origin: "linked" }))).toBeNull();
  });
});

describe("problemDetail", () => {
  it("keeps git's reason for the tooltip, only when the plain words left it out", () => {
    expect(problemDetail(repo({ state: "no-access", error: "warning: odd\nfatal: repository '/x' does not exist\nmore advice" }))).toBe("repository '/x' does not exist");
    expect(problemDetail(repo({ state: "no-access", error: "The copy was interrupted" }))).toBeNull();
    expect(problemDetail(repo({ state: "no-access", error: STALLED }))).toBeNull();
    expect(problemDetail(repo({ state: "missing", origin: "cloned", error: "other-repository" }))).toBeNull();
    expect(problemDetail(repo({ state: "ready" }))).toBeNull();
  });
});

describe("removeHint", () => {
  it("says the folder stays unless the copy never finished", () => {
    expect(removeHint(repo({ origin: "linked", state: "missing" }))).toMatch(/Its files stay/);
    expect(removeHint(repo({ origin: "cloned", state: "ready" }))).toMatch(/Its files stay/);
    expect(removeHint(repo({ origin: "cloned", state: "missing" }))).toMatch(/If its copy never finished/);
    expect(removeHint(repo({ origin: "cloned", state: "no-access" }))).toMatch(/If its copy never finished/);
  });
});

describe("outsideOf", () => {
  const root = "/Users/ana/Crew/workspaces/tienda";
  it("is nothing for a workspace all inside its folder", () => {
    expect(outsideOf({ path: root, root, repos: [repo({})] })).toBeNull();
    expect(outsideOf({ path: root, repos: [] })).toBeNull();
  });

  it("counts the folders still outside, and those being copied now", () => {
    const repos = [repo({ origin: "linked", state: "ready" }), repo({ origin: "folder", state: "cloning" }), repo({ origin: "local", state: "missing" })];
    expect(outsideOf({ path: "/Users/ana/shop", root, repos })).toEqual({ waiting: 1, copying: 1, failed: 0 });
  });

  it("counts apart the folders whose bring-in failed", () => {
    const repos = [repo({ origin: "linked", state: "ready", error: "Crew can’t read some of its files" }), repo({ origin: "linked", state: "ready" })];
    expect(outsideOf({ path: root, root, repos })).toEqual({ waiting: 2, copying: 0, failed: 1 });
  });

  it("says when only the chats still start outside", () => {
    expect(outsideOf({ path: "/Users/ana/shop", root, repos: [repo({ origin: "imported" })] })).toEqual({ waiting: 0, copying: 0, failed: 0 });
  });
});
