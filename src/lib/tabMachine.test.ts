import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "./types";

const where = vi.hoisted(() => ({ active: "local", home: "local", sessions: new Map<string, string>() }));
vi.mock("./client/registry", () => ({
  LOCAL: "local",
  envOf: () => where.active,
  homeEnvOf: () => where.home,
  machineOfSession: (id: string) => where.sessions.get(id) ?? null,
}));

const { envOfTab, placed, workspaceOfStrip } = await import("./tabMachine");

const file = (path: string): Tab => ({ id: `file:${path}`, kind: "file", path, relative: path });
const session = (id: string): Tab => ({ id: `session:${id}`, kind: "session", sessionId: id });

beforeEach(() => {
  where.active = "local";
  where.home = "local";
  where.sessions = new Map([["remote", "vps"]]);
});

describe("the machine of a tab", () => {
  it("is its session's, then its own, then the workspace's", () => {
    expect(envOfTab(session("remote"), "w")).toBe("vps");
    expect(envOfTab({ ...file("/a"), machine: "vps" }, "w")).toBe("vps");
    expect(envOfTab(file("/a"), "w@/repo-wt")).toBe("local");
    expect(workspaceOfStrip("w@/repo-wt")).toBe("w");
  });

  it("leaves a tab on this Mac as it always was", () => {
    const tab = file("/a");
    expect(placed(tab, null, [], "w")).toBe(tab);
    expect(placed(session("remote"), null, [], "w")).toEqual(session("remote"));
  });

  it("opens on the machine of the tab it was asked for in", () => {
    expect(placed(file("/a"), session("remote"), [], "w")).toMatchObject({ id: "file:/a#vps", machine: "vps" });
  });

  it("opens on the active machine with no tab to come from, and says this Mac when the workspace lives elsewhere", () => {
    where.active = "vps";
    where.home = "vps";
    expect(placed(file("/a"), null, [], "w")).toMatchObject({ id: "file:/a#vps", machine: "vps" });
    expect(placed({ ...file("/a"), machine: "local" }, null, [], "w")).toMatchObject({ id: "file:/a#local", machine: "local" });
  });

  it("finds a tab already open there under the id it had", () => {
    where.home = "vps";
    const held = file("/a");
    expect(placed(file("/a"), held, [held], "w")).toMatchObject({ id: "file:/a", machine: "vps" });
  });
});
