import { describe, expect, it } from "vitest";
import type { CentralStatus, Workspace } from "../protocol";
import { Holders } from "./holders";
import { LOCAL } from "./route";

const row = (id: string, path: string, more: Partial<Workspace> = {}): Workspace =>
  ({ id, name: id, path, createdAt: 0, home: false, slug: id, root: path, repos: [], ...more }) as Workspace;

const status = (node: string, central: string | null): CentralStatus => ({
  node,
  central: central ? { node: central, name: central } : null,
  machines: [],
  placements: [],
  workspaces: [],
  words: [],
});
const word = (workspaceId: string, node: string, on: boolean) => ({ workspaceId, node, on });

function holders(off: string[] = []) {
  const down = new Set(off);
  return { it: new Holders((env) => !down.has(env)), down };
}

/** This Mac follows the VPS, which is Central. */
function shared(off: string[] = []) {
  const { it, down } = holders(off);
  it.setNode(LOCAL, "mac");
  it.setNode("vps", "server");
  it.setShared(LOCAL, status("mac", "server"));
  it.setShared("vps", status("server", "server"));
  return { it, down };
}

describe("the active machine of a workspace", () => {
  it("is this Mac when it has the folder here, or when no machine has it", () => {
    const { it: on } = holders();
    on.put(LOCAL, [row("a", "/mac/a"), row("b", "")]);
    on.put("vps", [row("a", "/vps/a"), row("b", "")]);
    expect(on.activeEnv("a")).toBe(LOCAL);
    expect(on.activeEnv("b")).toBe(LOCAL);
    expect(on.activeEnv("unknown")).toBe(LOCAL);
  });

  it("is the machine that has the folder, one that is on before one that is off", () => {
    const { it: on, down } = holders(["old"]);
    on.put(LOCAL, [row("a", "")]);
    on.put("old", [row("a", "/old/a")]);
    on.put("vps", [row("a", "/vps/a")]);
    expect(on.activeEnv("a")).toBe("vps");
    down.add("vps");
    // Off or not, it is the one that has it: nothing is put on this Mac by itself.
    expect(on.activeEnv("a")).toBe("old");
  });

  it("follows what is on screen, while that machine still has the workspace", () => {
    const { it: on } = holders();
    on.put(LOCAL, [row("a", "/mac/a")]);
    on.put("vps", [row("a", "/vps/a")]);
    expect(on.show("a", "vps")).toBe(true);
    expect(on.show("a", "vps")).toBe(false);
    expect(on.activeEnv("a")).toBe("vps");
    on.drop("vps");
    expect(on.activeEnv("a")).toBe(LOCAL);
    on.put("vps", [row("a", "/vps/a")]);
    expect(on.activeEnv("a")).toBe(LOCAL);
    on.show("a", "vps");
    expect(on.show("a", null)).toBe(true);
  });
});

describe("where a new session starts", () => {
  const listed = (off: string[] = [], here = "/mac/a") => {
    const made = holders(off);
    made.it.put(LOCAL, [row("a", here), row("b", here)]);
    made.it.put("heavy", [row("a", "/heavy/a"), row("b", "")]);
    made.it.put("small", [row("a", ""), row("b", "/small/b")]);
    return made;
  };

  it("is the machine picked last, each workspace its own, whether or not it is set up there", () => {
    const { it: on } = listed();
    expect(on.pick("a", "heavy")).toBe(true);
    on.pick("b", "heavy");
    expect(on.start("a")).toEqual({ env: "heavy", away: null });
    expect(on.start("b")).toEqual({ env: "heavy", away: null });
    on.pick("a", "small");
    expect(on.activeEnv("a")).toBe("small");
    expect(on.activeEnv("b")).toBe("heavy");
  });

  it("goes along when the workspace is joined into another, unless that one has its own", () => {
    const on = holders().it;
    on.put(LOCAL, [row("into", "/into"), row("mine", "/mine")]);
    on.put("heavy", [row("from", "/from"), row("into", ""), row("mine", "")]);
    on.pick("from", "heavy");
    on.pick("mine", LOCAL);
    on.join("from", "mine");
    expect(on.start("mine").env).toBe(LOCAL);
    on.pick("from", "heavy");
    on.join("from", "into");
    expect(on.start("into").env).toBe("heavy");
  });

  it("is this Mac while the one picked is off, says which, and keeps the pick", () => {
    const { it: on, down } = listed(["heavy"]);
    on.pick("a", "heavy");
    expect(on.start("a")).toEqual({ env: LOCAL, away: "heavy" });
    down.delete("heavy");
    expect(on.start("a")).toEqual({ env: "heavy", away: null });
  });

  it("stays on the one picked while it is off and the workspace isn't here", () => {
    const { it: on } = listed(["heavy"], "");
    on.pick("a", "heavy");
    expect(on.start("a")).toEqual({ env: "heavy", away: null });
  });

  it("leaves a machine it was taken off, but not one that is just getting it", () => {
    const { it: on } = listed();
    on.pick("b", "heavy");
    on.put("heavy", [row("a", "/heavy/a"), row("b", "")]);
    expect(on.start("b").env).toBe("heavy");
    on.put("heavy", [row("a", "/heavy/a"), row("b", "/heavy/b")]);
    on.put("heavy", [row("a", "/heavy/a"), row("b", "")]);
    expect(on.start("b").env).toBe(LOCAL);
    // As one remembered from an earlier run.
    on.pick("b", "heavy", true);
    expect(on.start("b").env).toBe(LOCAL);
  });

  it("is where someone just put it, before its folder is there", () => {
    const { it: on } = shared();
    on.put(LOCAL, [row("new", "")]);
    on.put("vps", [row("new", "")]);
    on.setShared(LOCAL, { ...status("mac", "server"), words: [word("new", "server", true)] });
    expect(on.isOn("new", "vps")).toBe(true);
    expect(on.isOn("new", LOCAL)).toBe(false);
    expect(on.start("new")).toEqual({ env: "vps", away: null });
  });

  it("is not a machine that is off and hasn't heard it was taken off it", () => {
    const { it: on, down } = shared(["vps"]);
    on.put(LOCAL, [row("a", "/mac/a")]);
    on.put("vps", [row("a", "/vps/a")]);
    expect(on.isOn("a", "vps")).toBe(true);
    on.setShared(LOCAL, { ...status("mac", "server"), words: [word("a", "server", false)] });
    expect(on.isOn("a", "vps")).toBe(false);
    // On, its own row is what is so.
    down.delete("vps");
    expect(on.isOn("a", "vps")).toBe(true);
  });

  it("with no pick, is this Mac if it has it, else a machine that is on and has it", () => {
    const { it: on } = listed([], "");
    expect(on.start("a")).toEqual({ env: "heavy", away: null });
    expect(on.start("b")).toEqual({ env: "small", away: null });
    expect(listed().it.start("a")).toEqual({ env: LOCAL, away: null });
  });

  it("is this Mac, to be set up, when no machine has the workspace ready", () => {
    const { it: on } = holders();
    on.put(LOCAL, [row("new", "")]);
    on.put("heavy", [row("new", "")]);
    expect(on.start("new")).toEqual({ env: LOCAL, away: null });
  });

  it("forgets a machine that left the address book", () => {
    const { it: on } = listed();
    on.pick("a", "heavy");
    on.drop("heavy");
    expect(on.start("a")).toEqual({ env: LOCAL, away: null });
  });

  it("gives way to what is on screen", () => {
    const { it: on } = listed();
    on.pick("a", "heavy");
    on.show("a", LOCAL);
    expect(on.activeEnv("a")).toBe(LOCAL);
    // A chat of a machine it was taken off: its folders are another one's.
    on.show("a", "small");
    expect(on.activeEnv("a")).toBe("heavy");
    on.show("a", null);
    expect(on.activeEnv("a")).toBe("heavy");
  });
});

describe("what every machine shares", () => {
  it("goes to Central, and to this Mac's copy while Central is off", () => {
    const { it: on, down } = shared();
    on.put(LOCAL, [row("a", "/mac/a")]);
    on.put("vps", [row("a", "")]);
    expect(on.sharedEnv("a")).toBe("vps");
    down.add("vps");
    expect(on.sharedEnv("a")).toBe(LOCAL);
  });

  it("goes to Central for a workspace only another machine lists yet", () => {
    const { it: on } = shared();
    on.put("vps", [row("new", "")]);
    expect(on.sharedEnv("new")).toBe("vps");
  });

  it("stays on the machine when its workspaces are its own", () => {
    const { it: on } = holders();
    on.setShared(LOCAL, status("mac", null));
    on.put(LOCAL, [row("a", "/mac/a")]);
    on.put("vps", [row("b", "/vps/b")]);
    expect(on.sharedEnv("a")).toBe(LOCAL);
    expect(on.sharedEnv("b")).toBe("vps");
    expect(on.keeperOf(LOCAL)).toBeNull();
  });
});

describe("the list on screen", () => {
  it("has each workspace once, by the name Central keeps", () => {
    const { it: on } = shared();
    on.put(LOCAL, [row("home", "/mac/home", { home: true }), row("a", "/mac/a", { name: "Old name" })]);
    on.put("vps", [row("home", "/vps/home", { home: true }), row("a", "/vps/a", { name: "New name" }), row("b", "/vps/b")]);
    expect(on.merged().map((ws) => [ws.id, ws.name, ws.path])).toEqual([
      ["home", "home", "/mac/home"],
      ["a", "New name", "/mac/a"],
      ["b", "b", "/vps/b"],
    ]);
    expect(on.rowFor("a", "vps")?.path).toBe("/vps/a");
  });

  it("leaves out the Home of a machine that shares no list with this Mac", () => {
    const { it: on } = holders();
    on.put(LOCAL, [row("home", "/mac/home", { home: true })]);
    on.put("vps", [row("theirs", "/vps/home", { home: true }), row("b", "/vps/b")]);
    expect(on.merged().map((ws) => ws.id)).toEqual(["home", "b"]);
  });

  it("leaves out one deleted while the machine that had it is off", () => {
    const { it: on, down } = shared(["vps", "laptop"]);
    on.setNode("laptop", "air");
    on.setShared(LOCAL, { ...status("mac", "server"), machines: [{ node: "server", name: "s" }, { node: "air", name: "a" }] });
    on.put(LOCAL, [row("a", "")]);
    on.put("laptop", [row("a", "/air/a"), row("deleted", "/air/deleted")]);
    expect(on.merged().map((ws) => ws.id)).toEqual(["a"]);
    // Back on, it answers for itself.
    down.delete("laptop");
    expect(on.merged().map((ws) => ws.id)).toEqual(["a", "deleted"]);
  });

  it("does not bring back one just deleted that a machine still lists", () => {
    const { it: on } = shared();
    on.put(LOCAL, [row("a", "/mac/a")]);
    on.put("vps", [row("a", "/vps/a")]);
    on.forget("a");
    on.put(LOCAL, [row("a", "/mac/a")]);
    expect(on.merged()).toEqual([]);
    expect(on.knows("a")).toBe(false);
  });
});
