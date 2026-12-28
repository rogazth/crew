import { describe, expect, it } from "vitest";
import type { Choice } from "./models";
import { branchIn, everyAccess, firstPick, lastPicks, lostWith, preferredAgent, saysNothing, treesIn, withPick } from "./newSession";
import type { Session, Worktree } from "./types";

const pick = (provider: string, model = "", effort = "") => ({ provider, model, effort, serviceTier: "" });
const kept = (provider: string, model = "", effort = "") => ({ ...pick(provider, model, effort), access: "auto" as const });

describe("what a new session starts with", () => {
  const known = { picks: {}, last: null, preferred: null, installed: null };
  it("is the last pick, then the preferred agent, then Claude", () => {
    const picks = { codex: kept("codex", "gpt-6-luna", "low"), claude: kept("claude", "claude-haiku-5-5") };
    const preferred = kept("opencode", "opencode/big-pickle");
    expect(firstPick({ ...known, picks, last: "codex", preferred })).toEqual(pick("codex", "gpt-6-luna", "low"));
    expect(firstPick({ ...known, picks, preferred })).toEqual(pick("opencode", "opencode/big-pickle"));
    expect(firstPick(known)).toEqual(pick("claude", "claude-opus-5-5"));
  });

  it("is one its machine has, as it was picked last there is of it, and nothing where there is none", () => {
    const picks = { codex: kept("codex", "gpt-6-luna"), claude: kept("claude", "claude-haiku-5-5", "low") };
    expect(firstPick({ ...known, picks, last: "codex", installed: ["claude", "codex"] })?.provider).toBe("codex");
    expect(firstPick({ ...known, picks, last: "codex", installed: ["claude"] })).toEqual(pick("claude", "claude-haiku-5-5", "low"));
    expect(firstPick({ ...known, last: "codex", picks: { codex: picks.codex }, installed: ["opencode"] })).toEqual(pick("opencode"));
    expect(firstPick({ ...known, installed: [] })).toBeNull();
  });
});

describe("the picks the window before this one shares", () => {
  const old = JSON.stringify({ claude: { provider: "claude", model: "claude-opus-5-5", effort: "max", access: "full", serviceTier: "" }, gone: { provider: "gone" }, junk: 3 });

  it("are read as it writes them, without what is not a pick", () => {
    expect(lastPicks.parse(old)).toEqual({ claude: { ...kept("claude", "claude-opus-5-5", "max"), access: "full" } });
    expect(lastPicks.parse("not json")).toEqual({});
    expect(preferredAgent.parse(null)).toBeNull();
    expect(preferredAgent.parse('{"provider":"codex"}')).toEqual(kept("codex"));
    expect([null, "", "ask", "full"].map((raw) => everyAccess.parse(raw))).toEqual([null, null, "auto", "full"]);
  });

  it("keep the access it had, and never take a session's", () => {
    const choice: Choice = { ...pick("claude", "claude-haiku-5-5"), autonomy: "full" };
    expect(withPick(lastPicks.parse(old), choice).claude).toMatchObject({ model: "claude-haiku-5-5", access: "full" });
    expect(withPick({}, choice).claude).toMatchObject({ access: "auto" });
  });
});

it("says nothing only while its machine lists nothing of it, also an older one that leaves fields out", () => {
  const row = { kind: "terminal", status: "idle" } as Session;
  expect(saysNothing(row)).toBe(true);
  for (const more of [{ cursor: 2 }, { status: "working" }, { status: "error" }, { kind: "bot" }, { lastMessage: { text: "hi", at: 0, from: "user" } }] as Partial<Session>[]) expect(saysNothing({ ...row, ...more })).toBe(false);
});

describe("worktrees", () => {
  const tree = (path: string, branch: string | null, main = false) => ({ path, branch, main, add: 0, del: 0, dirty: 0, locked: null }) as Worktree;
  it("go by their branch, or by their folder without one", () => {
    expect(treesIn([tree("/a", "main", true), tree("/w/b", "feat/b"), tree("/w/c", null)])).toEqual([
      { path: "/w/b", name: "feat/b", dirty: 0, locked: false },
      { path: "/w/c", name: "c", dirty: 0, locked: false },
    ]);
  });
  it("are none in a repository with one checkout, and not to be had outside of one", () => {
    expect(treesIn([tree("/a", "main", true)])).toEqual([]);
    expect(treesIn([tree("/a", null, true)])).toBeNull();
    expect(treesIn([])).toBeNull();
  });
  it("say what goes with one that is removed", () => {
    const one = { path: "/w/b", name: "b", dirty: 0, locked: false };
    expect(lostWith(one, 0)).toBe("Its branch stays.");
    expect(lostWith({ ...one, dirty: 1 }, 2)).toBe("1 unsaved change and 2 chats in it will be deleted. Its branch stays.");
    expect(lostWith({ ...one, locked: true }, 0)).toBe("Another tool locked it. Its branch stays.");
  });
  it("are asked for with no spaces in the branch", () => expect(branchIn("  New  look ")).toBe("New-look"));
});
