import { describe, expect, it } from "vitest";
import type { Session, Workspace, Worktree } from "./types";
import {
  asListed,
  branchBase,
  branchError,
  branchSlug,
  isDirtyRefusal,
  removalCost,
  sessionFolder,
  sessionPath,
  throughLink,
  unlistedWorktrees,
  worktreeLabel,
  worktreeOf,
} from "./worktrees";

const workspace: Workspace = { id: "ws", name: "crew", path: "/repo", createdAt: 0 };
const tree = (path: string, branch: string | null, main = false): Worktree => ({
  path,
  branch,
  main,
  add: 0,
  del: 0,
  dirty: 0,
  locked: null,
});
const trees = [tree("/repo", "master", true), tree("/wt/feat", "feat/avatars")];
const session = (worktree: string | null) => ({ worktree }) as Session;

describe("sessionPath", () => {
  it("is the session's worktree while git lists it, else the main checkout", () => {
    expect(sessionPath(session(null), workspace, trees)).toBe("/repo");
    expect(sessionPath(session("/wt/feat"), workspace, trees)).toBe("/wt/feat");
    expect(sessionPath(session("/wt/gone"), workspace, trees)).toBe("/repo");
  });

  it("takes the session at its word until git has answered", () => {
    expect(sessionPath(session("/wt/gone"), workspace, null)).toBe("/wt/gone");
    expect(sessionPath(session(null), workspace, null)).toBe("/repo");
  });
});

describe("sessionFolder", () => {
  const old = { worktree: null, folder: "/Users/ana/shop" } as Session;

  it("is where a chat from before began, while its workspace works in its own folder", () => {
    expect(sessionFolder(old, "/repo", workspace)).toBe("/Users/ana/shop");
    expect(sessionFolder(session(null), "/repo", workspace)).toBe("/repo");
    expect(sessionFolder(null, "/repo", workspace)).toBe("/repo");
  });

  it("leaves one in a worktree there", () => {
    expect(sessionFolder({ ...old, worktree: "/wt/feat" }, "/wt/feat", workspace)).toBe("/wt/feat");
  });
});

describe("throughLink", () => {
  const linked = {
    ...workspace,
    path: "/ws/tienda",
    root: "/ws/tienda",
    repos: [{ name: "shop-2", path: "/Users/ana/shop", state: "ready" }],
  } as unknown as Workspace;

  it("names a path in a linked folder by its link, and leaves the rest alone", () => {
    expect(throughLink("/Users/ana/shop/src/a.ts", linked)).toBe("/ws/tienda/shop-2/src/a.ts");
    expect(throughLink("/Users/ana/shop", linked)).toBe("/ws/tienda/shop-2");
    expect(throughLink("/Users/ana/shopping/a.ts", linked)).toBe("/Users/ana/shopping/a.ts");
    expect(throughLink("/ws/tienda/notes", linked)).toBe("/ws/tienda/notes");
    expect(throughLink("/Users/ana/shop/src", { ...linked, path: "/Users/ana/shop" })).toBe("/Users/ana/shop/src");
  });
});

describe("unlistedWorktrees", () => {
  const of = (worktree: string | null, workspaceId = "ws") => ({ worktree, workspaceId }) as Session;

  it("names the worktrees this workspace's sessions run in that git has not listed yet", () => {
    const sessions = [of("/wt/new"), of("/wt/feat"), of(null), of("/wt/new"), of("/wt/other", "ws2"), of("/wt/a")];
    expect(unlistedWorktrees(sessions, workspace, trees)).toBe("/wt/a\n/wt/new");
  });

  it("is empty when git lists them all", () => {
    expect(unlistedWorktrees([of("/wt/feat"), of(null)], workspace, trees)).toBe("");
  });
});

describe("worktreeOf", () => {
  it("finds a session's worktree, falling back to the main checkout", () => {
    expect(worktreeOf(session("/wt/feat"), workspace, trees)?.branch).toBe("feat/avatars");
    expect(worktreeOf(session("/wt/gone"), workspace, trees)?.branch).toBe("master");
  });
});

describe("branch names", () => {
  it("rejects what git would", () => {
    expect(branchError("feat/sidebar-v2")).toBeNull();
    expect(branchError("")).toBe("Branch is required");
    expect(branchError("has space")).not.toBeNull();
    expect(branchError("a..b")).not.toBeNull();
    expect(branchError("feat/")).not.toBeNull();
  });

  it("turns words into one", () => {
    expect(branchSlug("Lorem ipsum")).toBe("lorem-ipsum");
    expect(branchSlug("  feat/New login page! ")).toBe("feat/new-login-page");
    expect(branchSlug("Añadir canción")).toBe("anadir-cancion");
    expect(branchSlug("a..b // c")).toBe("a.b/c");
    expect(branchSlug("fix/")).toBe("fix");
    expect(branchSlug(" ?! ")).toBeNull();
  });
});

describe("removing a worktree", () => {
  it("counts what goes with the folder", () => {
    expect(removalCost(0, 0)).toBe("The folder is deleted; the branch stays.");
    expect(removalCost(1, 1)).toBe("1 uncommitted change is lost with the folder. 1 session ends with it.");
    expect(removalCost(3, 2)).toBe("3 uncommitted changes are lost with the folder. 2 sessions end with it.");
  });

  it("says a tool's lock is broken, with its reason when it gave one", () => {
    expect(removalCost(0, 0, "")).toBe("A tool locked it; the lock is broken. The folder is deleted; the branch stays.");
    expect(removalCost(0, 0, "claude agent")).toBe(
      "A tool locked it (claude agent); the lock is broken. The folder is deleted; the branch stays.",
    );
  });

  it("tells crewd's refusal over uncommitted work from any other failure", () => {
    expect(isDirtyRefusal(new Error("/wt/feat has uncommitted changes"))).toBe(true);
    expect(isDirtyRefusal(new Error("The main checkout cannot be removed"))).toBe(false);
    expect(isDirtyRefusal("/wt/feat has uncommitted changes")).toBe(false);
  });

  it("asks again, forced, when crewd finds a lock", () => {
    expect(isDirtyRefusal(new Error("/wt/agent is locked"))).toBe(true);
    expect(isDirtyRefusal(new Error("/wt/agent is locked: claude session x (pid 9)"))).toBe(true);
  });
});

describe("naming a worktree", () => {
  it("names a detached one by its folder, so agents' worktrees tell apart", () => {
    expect(worktreeLabel(tree("/wt/feat", "feat/avatars"))).toBe("feat/avatars");
    expect(worktreeLabel(tree("/repo", null, true))).toBe("repo");
    // The workspace's own folder is called as the workspace, not as the folder on disk; on a branch, by the branch.
    const own = { path: "/w/vibra-clasica", name: "Vibra clásica" };
    const label = (branch: string | null) => asListed([tree("/w/vibra-clasica", branch, true)], own).map(worktreeLabel);
    expect(label(null)).toEqual(["Vibra clásica"]);
    expect(label("main")).toEqual(["main"]);
    expect(worktreeLabel(tree("/home/agent/worktrees/agent-a1b2/", null))).toBe("agent-a1b2");
  });
});

describe("where a workspace's branches come from", () => {
  it("is what crewd says", () => {
    expect(branchBase({ ...workspace, branchBase: { path: "/w/shop/shop", blocked: null } })).toEqual({
      path: "/w/shop/shop",
      blocked: null,
    });
    const blocked = "Branches across several repositories are coming soon.";
    expect(branchBase({ ...workspace, branchBase: { path: null, blocked } })).toEqual({ path: null, blocked });
    expect(branchBase({ ...workspace, branchBase: { path: null, blocked: null } }).blocked).toBeTruthy();
  });

  it("is the workspace's folder on a machine whose Crew doesn't say", () => {
    expect(branchBase(workspace)).toEqual({ path: "/repo", blocked: null });
    expect(branchBase(null)).toEqual({ path: "", blocked: null });
  });
});
