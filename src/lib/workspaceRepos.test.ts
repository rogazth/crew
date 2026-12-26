import { describe, expect, it } from "vitest";
import { acrossMachines, acrossSummary, removesOn, type PlacedRepo, type RepoMachine } from "./workspaceRepos";
import type { CentralRepo } from "./protocol";

const repo = (name: string, patch: Partial<PlacedRepo> = {}): PlacedRepo => ({
  key: `github.com/acme/${name}`,
  also: [],
  name,
  state: "ready",
  origin: "cloned",
  path: `/w/${name}`,
  error: null,
  ...patch,
});
const machine = (name: string, repos: PlacedRepo[], patch: Partial<RepoMachine> = {}): RepoMachine => ({
  key: name,
  name,
  local: false,
  envId: name,
  on: true,
  here: true,
  repos,
  ...patch,
});
const mac = (repos: PlacedRepo[], patch: Partial<RepoMachine> = {}) => machine("This Mac", repos, { local: true, envId: "local", ...patch });
const listed = (name: string, patch: Partial<CentralRepo> = {}): CentralRepo => ({
  key: `github.com/acme/${name}`,
  name,
  url: `https://github.com/acme/${name}.git`,
  localOnly: null,
  folderNode: null,
  folderPath: null,
  ...patch,
});
const label = (machines: RepoMachine[]) => acrossSummary(acrossMachines(machines, []).repos[0]!).label;

describe("a workspace's repositories over its machines", () => {
  it("has each repository once, in the list's order, whatever each machine calls it", () => {
    const fork = repo("shop-2", { key: "github.com/me/shop", also: ["github.com/acme/shop"] });
    const { repos } = acrossMachines([mac([repo("web"), repo("shop")]), machine("falcon", [fork])], [listed("shop"), listed("web"), listed("new")]);
    expect(repos.map((one) => one.name)).toEqual(["shop", "web", "new"]);
    expect(repos[0]!.at.map((place) => place.repo?.name ?? null)).toEqual(["shop", "shop-2"]);
    expect(repos[0]!.keys).toEqual(["github.com/acme/shop", "github.com/me/shop"]);
    expect(repos[2]!.at.map((place) => place.repo)).toEqual([null, null]);
  });

  it("lists what has no address under its machine only", () => {
    const notes = repo("notes", { key: "folder:mac:1", origin: "folder" });
    const data = repo("data", { key: "local:falcon:1", origin: "local", state: "missing" });
    const across = acrossMachines([mac([notes]), machine("mini", []), machine("falcon", [data])], [listed("notes", { key: "folder:mac:1", localOnly: "mac" })]);
    expect(across.repos).toEqual([]);
    expect(across.folders.map((group) => [group.machine.name, group.folders.map((folder) => folder.name)])).toEqual([
      ["This Mac", ["notes"]],
      ["falcon", ["data"]],
    ]);
  });

  it("says what is wrong first, then what is coming, then where it is", () => {
    const denied = repo("api", { state: "no-access" });
    const coming = repo("api", { state: "cloning" });
    expect(label([mac([repo("api")]), machine("falcon", [repo("api")])])).toBe("Ready on both machines");
    expect(label([mac([repo("api")]), machine("falcon", [repo("api")]), machine("mini", [repo("api")])])).toBe("Ready on all 3 machines");
    expect(label([mac([repo("api")]), machine("falcon", [])])).toBe("Ready on 1 of 2 machines");
    expect(label([mac([repo("api")]), machine("falcon", [coming])])).toBe("Copying to falcon…");
    expect(label([mac([coming]), machine("falcon", [coming])])).toBe("Copying to 2 machines…");
    expect(label([mac([repo("api")]), machine("falcon", [coming], { on: false })])).toBe("Ready on 1 of 2 machines");
    expect(label([mac([coming]), machine("falcon", [denied])])).toBe("Couldn’t copy on falcon");
    expect(label([mac([denied]), machine("falcon", [repo("api")])])).toBe("Couldn’t copy on this Mac");
    expect(label([mac([denied]), machine("falcon", [denied])])).toBe("Needs attention on 2 machines");
  });
});

describe("who is asked to take it out", () => {
  const has = (one: RepoMachine) => one.repos.length > 0;
  it("is one that is on and has it, this Mac first, else any that is on", () => {
    expect(removesOn([machine("falcon", [repo("api")]), mac([repo("api")])], has)).toBe("local");
    expect(removesOn([mac([]), machine("falcon", [repo("api")], { on: false }), machine("mini", [repo("api")])], has)).toBe("mini");
    expect(removesOn([machine("mini", []), mac([]), machine("falcon", [repo("api")], { on: false })], has)).toBe("local");
    expect(removesOn([machine("falcon", [repo("api")], { on: false })], has)).toBeUndefined();
  });
});
