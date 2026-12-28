import { expect, it, vi } from "vitest";
import type { PtyEntry } from "../lib/protocol";

vi.mock("../lib/media", () => ({ TIGHT: "", PHONE: "", matches: () => false, onMatch: () => () => {} }));
const crewd = vi.hoisted(() => ({ list: [] as unknown[], fails: false, killed: [] as string[] }));
vi.mock("../lib/client", () => ({
  client: {
    on: () => {},
    request: async (method: string, params: { id: string }) => {
      if (method === "pty_kill") return void crewd.killed.push(params.id);
      if (crewd.fails) throw new Error("Unknown method: pty_list");
      return crewd.list;
    },
  },
}));

const { letBe, lookForLeft, leftIn, openLeft, useLeft } = await import("./terminalsLeft");
const { keptOf, startTerminals, useTerminals } = await import("./terminals");
const { openTerminal, stripOf, useTabs } = await import("./tabs");

startTerminals();

const entry = (id: string, changes: Partial<PtyEntry> = {}): PtyEntry => ({ id: `terminal:${id}`, pid: 7, workspaceId: "w", startedAt: 1, unattendedSince: 5, program: null, folder: "/a/b", busy: false, ...changes });
const kept = { workspaceId: "w", envId: "local", folder: "", pid: null, up: false, grid: { cols: 80, rows: 24 }, modes: "", title: "" };
const opened = () => {
  const id = openTerminal("w", "right");
  useTerminals.setState((state) => ({ kept: { ...state.kept, [id]: kept } }));
  return id;
};

it("takes those of the workspace that nobody holds", () => {
  const all = [entry("a"), entry("ours"), entry("b", { unattendedSince: null }), entry("c", { workspaceId: "other" }), entry("x", { id: "process:1:2" }), { ...entry("d"), workspaceId: undefined } as unknown as PtyEntry];
  expect(leftIn(all, "w", (id) => id === "ours").map(({ id }) => id)).toEqual(["terminal:a"]);
});

it("brings them back as tabs, and goes to the first", async () => {
  crewd.list = [entry("a", { program: "sleep" }), entry("b")];
  const id = opened();
  await lookForLeft(id);
  openLeft("w", "right", id);
  expect(stripOf(useTabs.getState(), "w", "right")).toMatchObject({ tabs: [{ key: `terminal:${id}` }, { key: "terminal:a" }, { key: "terminal:b" }], active: "terminal:a" });
  expect(keptOf("a")).toMatchObject({ up: true, pid: 7, title: "sleep", folder: "/a/b" });
  expect(keptOf("b")!.title).toBe("b");
  expect(crewd.killed).toEqual([]);
  // They have tabs now.
  await lookForLeft(id);
  expect(useLeft.getState()[id]).toBeUndefined();
});

it("does not speak again of those that were let be, nor on an older crewd", async () => {
  crewd.list = [entry("c")];
  const id = opened();
  await lookForLeft(id);
  expect(useLeft.getState()[id]).toHaveLength(1);
  letBe(id);
  await lookForLeft(id);
  expect(useLeft.getState()[id]).toBeUndefined();
  crewd.list = [entry("d")];
  crewd.fails = true;
  await lookForLeft(id);
  expect(useLeft.getState()[id]).toBeUndefined();
});
