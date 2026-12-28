import { describe, expect, it } from "vitest";
import type { WorkspaceRepo } from "./protocol";
import { INTERRUPTED, problemDetail, problemText, STALLED, stateOf } from "./repoState";

const repo = (over: Partial<WorkspaceRepo>): WorkspaceRepo => ({
  key: "github.com/acme/shop",
  also: [],
  name: "shop",
  path: "/Users/ana/Crew/workspaces/tienda/shop",
  origin: "cloned",
  state: "ready",
  url: "git@github.com:acme/shop.git",
  error: null,
  ...over,
});

describe("how a repository reads", () => {
  it("names each state in a word, with a tone", () => {
    expect(stateOf(repo({ state: "ready" }))).toEqual({ label: "Ready", tone: "ok" });
    expect(stateOf(repo({ state: "cloning" }))).toEqual({ label: "Copying…", tone: "busy" });
    expect(stateOf(repo({ state: "no-access" }))).toEqual({ label: "Couldn’t copy", tone: "problem" });
    expect(stateOf(repo({ state: "missing", origin: "linked" }))).toEqual({ label: "Folder not found", tone: "problem" });
    expect(stateOf(repo({ state: "missing", origin: "cloned", error: "other-repository" }))).toEqual({ label: "Folder changed", tone: "problem" });
    expect(stateOf(repo({ state: "overlap", origin: "linked" }))).toEqual({ label: "Not linked", tone: "ok" });
    expect(stateOf(repo({ state: "ready", origin: "linked" }))).toEqual({ label: "Linked", tone: "ok" });
  });

  it("explains a failed copy without git's words when a plainer one fits", () => {
    expect(problemText(repo({ state: "ready" }))).toBeNull();
    expect(problemText(repo({ state: "ready", error: "kept-credentials" }))).toMatch(/still saved in its copy/);
    expect(problemText(repo({ state: "no-access", error: INTERRUPTED }))).toBe("The app closed before the copy finished.");
    expect(problemText(repo({ state: "no-access", error: STALLED }))).toMatch(/stopped moving/);
    expect(problemText(repo({ state: "no-access", error: "fatal: could not read Username for 'https://github.com'" }))).toMatch(/have access/);
    expect(problemText(repo({ state: "no-access", error: "fatal: Could not resolve host: github.com" }))).toMatch(/connection/);
    expect(problemText(repo({ state: "no-access", error: "something odd" }))).toBe("It couldn’t be copied. Check the address and try again.");
    const ssh = "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.";
    expect(problemText(repo({ state: "no-access", error: ssh }))).toMatch(/have access/);
    expect(problemText(repo({ state: "no-access", error: "warning: odd\nfatal: repository '/x' does not exist\nmore advice" }))).toMatch(/couldn’t be copied/);
    expect(problemText(repo({ state: "missing", origin: "linked" }))).toMatch(/put it back/);
    expect(problemText(repo({ state: "missing", origin: "cloned" }))).toMatch(/Copy it again/);
    expect(problemText(repo({ state: "missing", origin: "cloned", error: "other-repository" }))).toMatch(/Another repository is in its folder/);
    // A linked folder has no copy to make again.
    expect(problemText(repo({ state: "missing", origin: "linked", error: "other-repository" }))).toMatch(/link the folder again/);
    expect(problemText(repo({ state: "overlap", origin: "linked", error: "holds" }))).toMatch(/folder is inside it/);
    expect(problemText(repo({ state: "overlap", origin: "linked", error: "inside" }))).toMatch(/already inside this workspace’s folder/);
  });

  it("explains a folder's copy that failed, from when folders were copied", () => {
    const imported = (error: string) => problemText(repo({ state: "no-access", origin: "imported", error }));
    expect(imported("The folder it comes from isn’t there anymore: /Users/ana/notes")).toMatch(/Put it back/);
    expect(imported("Something else is already in /x/notes")).toMatch(/Something else has its name/);
    expect(imported("No space left on device (os error 28)")).toMatch(/enough space/);
    expect(imported("Permission denied (os error 13)")).toMatch(/can’t be read/);
    const part = "This repository was downloaded only in part, and Crew couldn’t get what it’s missing from where it came from. fatal: unable to access: Permission denied";
    expect(imported(part)).toMatch(/add it by its address/);
    expect(imported("This folder keeps its history in another one, and nothing in it has been committed yet.")).toMatch(/Commit something in it/);
    expect(imported("odd")).toBe("The folder couldn’t be copied. Try again.");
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
