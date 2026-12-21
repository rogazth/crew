import { describe, expect, it } from "vitest";
import { DEFAULT_DEADLINE, deadlineFor } from "./deadlines";

const SECOND = 1_000;

/**
 * What the daemon may take for one call, adding up its own limits. Where the
 * steps repeat (an owner, an account, a tab), for a generous number of them.
 */
const DAEMON_MAY_TAKE: Record<string, number> = {
  // FINISH_TIMEOUT and its margin (provider_servers.rs).
  provider_server_callback: 95 * SECOND,
  // Reading the CLI's servers, taking one out, reloading, and finding the CLI.
  provider_server_remove: 60 * SECOND,
  // Status, organizations, then two rounds of eight owners (github.rs).
  github_repos: 145 * SECOND,
  github_search: 65 * SECOND,
  // Two tokens revoked at thirty seconds each; four accounts of a connector (net.rs).
  account_remove: 60 * SECOND,
  connector_remove: 240 * SECOND,
  // Ten accounts signed out one after another.
  vault_retire: 600 * SECOND,
  // The calls under way, then ten accounts' refreshes (flow/moving.rs).
  vault_move_seal: 230 * SECOND,
  vault_move_land: 600 * SECOND,
  vault_move_settle: 600 * SECOND,
  vault_move_wait: 600 * SECOND,
  // The first question, where it signs in, and the registration: eight requests.
  connector_connect: 240 * SECOND,
  // OpenCode's server starting (opencode_server.rs).
  commands_list: 90 * SECOND,
  // Thirty dev servers that ignore their stop, at eight seconds each (process/mod.rs).
  workspace_delete: 240 * SECOND,
  // Five git steps at thirty seconds (worktree.rs).
  worktree_list: 150 * SECOND,
  // The page's load, and its cookies before it (browser_tools.rs).
  agent_browser_show: 85 * SECOND,
  agent_browser_close: 60 * SECOND,
  // As long as the calls that do the same work.
  turn_send_now: deadlineFor("turn_start")!.ms - 1,
  routine_run_now: deadlineFor("turn_start")!.ms - 1,
  routine_delete: deadlineFor("turn_start")!.ms - 1,
  sessions_expire: deadlineFor("session_delete")!.ms,
  list_project_files: deadlineFor("search_files")!.ms - 1,
};

describe("call deadlines", () => {
  it.each(Object.entries(DAEMON_MAY_TAKE))("waits for %s longer than the daemon may take", (method, ms) => {
    expect(deadlineFor(method)?.ms).toBeGreaterThan(ms);
  });

  it("keeps a minute for a plain read, and none for what waits on the person", () => {
    expect(deadlineFor("session_list")).toBe(DEFAULT_DEADLINE);
    expect(deadlineFor("browser_cookies_read")).toBeNull();
  });
});
