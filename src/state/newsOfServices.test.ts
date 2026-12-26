import { expect, it, vi } from "vitest";
import type { ProcessRun } from "../lib/protocol";

vi.mock("./notices", () => ({ settle: () => {}, tell: () => {} }));
vi.mock("./services", () => ({}));
vi.mock("./workspaces", () => ({}));
vi.mock("./onScreen", () => ({}));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({}));

const { fallen } = await import("./newsOfServices");
const run = (state: ProcessRun["state"], exitCode: number | null, startedAt = 1, worktree: string | null = null) => ({ state, exitCode, startedAt, worktree }) as ProcessRun;

it("tells the runs that ended badly from those that ended well, were stopped or are started again", () => {
  const runs = [run("exited", 0), run("stopped", null, 1, "/a"), run("starting", 1, 1, "/b"), run("exited", 1, 1, "/c"), run("crashed", 1, 1, "/d")];
  expect(fallen(new Map(), runs).map(({ worktree }) => worktree)).toEqual(["/c", "/d"]);
});

it("does not tell one again, but another that fell as soon as it was up", () => {
  const before = new Map([[null, { standing: "failed" as const, startedAt: 1 }]]);
  expect(fallen(before, [run("exited", 1, 1)])).toEqual([]);
  expect(fallen(before, [run("exited", 1, 2)])).toHaveLength(1);
});
