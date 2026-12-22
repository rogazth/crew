import { describe, expect, it } from "vitest";
import { LOCAL, envForPane, envForPath, routeEnv, type RouteMaps } from "./route";

function maps(partial: Partial<RouteMaps> = {}): RouteMaps {
  return {
    workspace: partial.workspace ?? new Map(),
    session: partial.session ?? new Map(),
    path: partial.path ?? new Map(),
    routine: partial.routine ?? new Map(),
    process: partial.process ?? new Map(),
    ...(partial.shared && { shared: partial.shared }),
    ...(partial.pane && { pane: partial.pane }),
  };
}

describe("routeEnv", () => {
  it("keeps preferences, the browser and the address book on this Mac", () => {
    const known = maps({ workspace: new Map([["w", "vps"]]) });
    expect(routeEnv("state_get", { key: "rail_order" }, known)).toBe(LOCAL);
    expect(routeEnv("browser_history_list", {}, known)).toBe(LOCAL);
    expect(routeEnv("messages_search", { text: "hi" }, known)).toBe(LOCAL);
    expect(routeEnv("remote_list", {}, known)).toBe(LOCAL);
  });

  it("sends a search inside one chat to the daemon holding it", () => {
    const known = maps({ session: new Map([["s", "vps"], ["t", LOCAL]]) });
    expect(routeEnv("messages_search", { query: "x", sessionIds: ["s"] }, known)).toBe("vps");
    expect(routeEnv("messages_search", { query: "x", sessionIds: ["s", "t"] }, known)).toBe(LOCAL);
    expect(routeEnv("messages_search", { query: "x", sessionIds: [] }, known)).toBe(LOCAL);
  });

  it("follows a workspace, a session and a path to the daemon that owns them", () => {
    const known = maps({
      workspace: new Map([["w", "vps"]]),
      session: new Map([["s", "vps"]]),
      path: new Map([["/home/agent/app", "vps"]]),
      routine: new Map([["r", "vps"]]),
    });
    expect(routeEnv("session_list", { workspaceId: "w" }, known)).toBe("vps");
    expect(routeEnv("turn_start", { sessionId: "s" }, known)).toBe("vps");
    expect(routeEnv("pty_spawn", { id: "s" }, known)).toBe("vps");
    expect(routeEnv("workspace_rename", { id: "w" }, known)).toBe("vps");
    expect(routeEnv("read_text_file", { path: "/home/agent/app/src/main.ts" }, known)).toBe("vps");
    expect(routeEnv("routine_delete", { id: "r" }, known)).toBe("vps");
    expect(routeEnv("read_text_file", { path: "/Users/me/notes.md" }, known)).toBe(LOCAL);
  });

  it("sends a path no workspace holds, and the machine questions, to the focused machine", () => {
    const known = maps({ path: new Map([["/home/agent/app", "vps"]]) });
    expect(routeEnv("path_exists", { path: "/etc/hosts" }, known, undefined, "vps")).toBe("vps");
    expect(routeEnv("path_exists", { path: "/etc/hosts" }, known)).toBe(LOCAL);
    expect(routeEnv("agent_installed", { names: ["claude"] }, known, undefined, "vps")).toBe("vps");
    expect(routeEnv("write_temp_file", { extension: "png" }, known, undefined, "vps")).toBe("vps");
  });

  it("follows a terminal's PTY, named for its pane, to its workspace's machine", () => {
    const known = maps({ workspace: new Map([["w", "vps"]]) });
    expect(routeEnv("pty_attach", { id: "w/stub:terminal:t", from: 0 }, known)).toBe("vps");
    expect(routeEnv("pty_write", { id: "w@/home/agent/app-wt/stub:terminal:t", data: "x" }, known)).toBe("vps");
    expect(routeEnv("pty_kill", { id: "other/stub:terminal:t" }, known)).toBe(LOCAL);
  });

  it("follows a command's PTY, named for the command alone, to its machine", () => {
    const known = maps({ workspace: new Map([["w", "vps"]]), process: new Map([["p", "vps"]]) });
    expect(routeEnv("pty_attach", { id: "process:p:main", from: 0 }, known)).toBe("vps");
    expect(routeEnv("pty_write", { id: "process:p:wt-00000000000000ff", data: "x" }, known)).toBe("vps");
    expect(routeEnv("pty_attach", { id: "process:unknown:main", from: 0 }, known)).toBe(LOCAL);
    expect(envForPane("process:p:main", known)).toBe("vps");
  });

  it("lets the caller name the machine, as opening a folder does", () => {
    expect(routeEnv("workspace_create", { name: "app", path: "/home/agent/app" }, maps(), "vps")).toBe("vps");
  });

  it("follows a session and a command to their own machine, wherever their workspace is worked on", () => {
    const known = maps({
      workspace: new Map([["w", LOCAL]]),
      session: new Map([["s", "vps"]]),
      process: new Map([["p", "vps"]]),
    });
    expect(routeEnv("session_rename", { workspaceId: "w", sessionId: "s" }, known)).toBe("vps");
    expect(routeEnv("process_update", { id: "p", workspaceId: "w" }, known)).toBe("vps");
    expect(routeEnv("session_create", { workspaceId: "w" }, known)).toBe(LOCAL);
  });

  it("sends what every machine shares of a workspace to who keeps it, and the rest to its active machine", () => {
    const known = maps({ workspace: new Map([["w", "vps"]]), shared: () => "central" });
    expect(routeEnv("workspace_rename", { id: "w" }, known)).toBe("central");
    expect(routeEnv("workspace_icon_get", { id: "w" }, known)).toBe("central");
    expect(routeEnv("workspace_icon_set", { id: "w" }, known)).toBe("central");
    expect(routeEnv("workspace_delete", { id: "w" }, known)).toBe("central");
    expect(routeEnv("session_list", { workspaceId: "w" }, known)).toBe("vps");
    expect(routeEnv("workspace_rename", { id: "unknown" }, known)).toBe(LOCAL);
  });

  it("reads the machine at the end of a terminal's id, and its workspace's usual one without it", () => {
    const known = maps({ workspace: new Map([["w", "vps"]]), pane: () => LOCAL });
    expect(envForPane("w/stub:terminal:t#studio", known)).toBe("studio");
    expect(envForPane("w@/repo#2/stub:terminal:t", known)).toBe(LOCAL);
    expect(envForPane("w/stub:terminal:t", known)).toBe(LOCAL);
  });

  it("picks the longest directory when a worktree sits inside a workspace", () => {
    const paths = new Map([
      ["/home/agent/app", "vps"],
      ["/home/agent/app-other", "home"],
    ]);
    expect(envForPath("/home/agent/app/src/a.ts", paths)).toBe("vps");
    expect(envForPath("/home/agent/app-other/x", paths)).toBe("home");
  });
});
