/**
 * How long the app waits for a daemon to answer one call before it gives up
 * on it. The daemon answers each call on its own task, so its heartbeat keeps
 * the socket up while one handler hangs: without a deadline that call's
 * spinner would turn for good.
 *
 * Giving up does not undo anything: the work may still finish on the machine,
 * and a late answer is dropped. The caller's error path runs, so whatever it
 * holds busy (a dialog, a button) lets go.
 */
export type Deadline = {
  ms: number;
  /**
   * Counted from the last answer to a call of the same method on that
   * connection, not from the send: an upload's pieces queue behind each other
   * on a slow link, and while they keep landing the one at the back is not stuck.
   */
  progress?: boolean;
};

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** Most calls read or write the store, or a few files. */
export const DEFAULT_DEADLINE: Deadline = { ms: MINUTE };

/**
 * Calls that wait on the person (a keychain prompt) have none. The rest wait
 * on git, a CLI, the network or a browser page, each with its own limit on the
 * machine, which these leave room for.
 */
const DEADLINES: Record<string, Deadline | null> = {
  // macOS asks the person to unlock the keychain; they take as long as they take.
  browser_cookies_read: null,
  // The system asks for their password on that machine, for five minutes at most.
  phone_allow: null,
  tailscale_allow: null,

  // Git, bounded on the machine at ten minutes (worktree.rs), plus the quick steps around it.
  worktree_add: { ms: 15 * MINUTE },
  worktree_remove: { ms: 15 * MINUTE },
  // Several steps of up to thirty seconds each, longer on a slow disk.
  worktree_list: { ms: 3 * MINUTE },
  // A folder and its repositories' rows; copies run after the answer.
  workspace_create_new: { ms: 5 * MINUTE },
  workspace_prepare: { ms: 5 * MINUTE },
  workspace_repo_inspect: { ms: 3 * MINUTE },
  workspace_repo_add: { ms: 3 * MINUTE },
  workspace_repo_retry: { ms: 3 * MINUTE },
  // Stops a copy still running, then deletes its files.
  workspace_repo_remove: { ms: 3 * MINUTE },

  // A CLI that has to start, sign in or answer initialize first.
  turn_start: { ms: 3 * MINUTE },
  // One routine starts at a time: each waits for the one before.
  routine_run_now: { ms: 3 * MINUTE },
  routine_delete: { ms: 3 * MINUTE },
  session_create: { ms: 3 * MINUTE },
  session_restart: { ms: 3 * MINUTE },
  session_switch_provider: { ms: 3 * MINUTE },
  commands_list: { ms: 3 * MINUTE },
  commands_reload: { ms: 3 * MINUTE },
  mcp_login: { ms: 3 * MINUTE },
  mcp_reconnect: { ms: 3 * MINUTE },
  mcp_toggle: { ms: 3 * MINUTE },
  provider_server_sign_in: { ms: 3 * MINUTE },
  // The CLI has a minute and a half to trade the code for its sign-in.
  provider_server_callback: { ms: 3 * MINUTE },
  provider_server_off: { ms: 3 * MINUTE },
  provider_server_remove: { ms: 3 * MINUTE },
  provider_job_start: { ms: 3 * MINUTE },
  provider_login_start: { ms: 3 * MINUTE },
  provider_account_create: { ms: 3 * MINUTE },
  agent_installed: { ms: 3 * MINUTE },
  agent_resolve: { ms: 3 * MINUTE },
  agent_resolve_claude: { ms: 3 * MINUTE },
  agent_models: { ms: 3 * MINUTE },
  // Each runs a provider's CLI, one Claude CLI at a time.
  usage_read: { ms: 3 * MINUTE },
  provider_status: { ms: 3 * MINUTE },
  provider_accounts: { ms: 3 * MINUTE },
  provider_account_logout: { ms: 3 * MINUTE },
  // Stops what runs there first: turns, and dev servers with their stop grace, one after another.
  workspace_delete: { ms: 10 * MINUTE },
  session_delete: { ms: 3 * MINUTE },
  // Every conversation past its date, one after another.
  sessions_expire: { ms: 15 * MINUTE },

  // A dev server gets its stop grace, then its group is killed.
  process_start: { ms: 3 * MINUTE },
  process_restart: { ms: 3 * MINUTE },
  process_stop: { ms: 3 * MINUTE },
  process_delete: { ms: 3 * MINUTE },

  // A browser action may wait on the page (`browser_wait_for` up to a minute).
  browser_tool: { ms: 3 * MINUTE },
  // Opens the page in the person's browser, with its cookies, and waits for it to load.
  agent_browser_show: { ms: 3 * MINUTE },
  // Each tab's sign-ins are saved before it closes.
  agent_browser_close: { ms: 3 * MINUTE },
  agent_browser_close_session: { ms: 3 * MINUTE },

  // GitHub's CLI. Repositories are listed for eight owners at a time, up to a minute each round.
  github_status: { ms: 3 * MINUTE },
  github_repos: { ms: 5 * MINUTE },
  github_search: { ms: 3 * MINUTE },

  // Other machines and providers: each step has its own limit, a vault may take several.
  vault_start: { ms: 5 * MINUTE },
  // Every account is signed out at its service, one after another, up to a minute each.
  vault_retire: { ms: 15 * MINUTE },
  // The calls under way end first, up to half a minute, and each account's refresh.
  vault_move_seal: { ms: 5 * MINUTE },
  // The new vault signs out the accounts it had of its own, one after another; asking how it went waits for that.
  vault_move_land: { ms: 15 * MINUTE },
  vault_move_settle: { ms: 15 * MINUTE },
  vault_move_wait: { ms: 15 * MINUTE },
  vault_join: { ms: 3 * MINUTE },
  vault_callback: { ms: 3 * MINUTE },
  // Finding where a server signs in takes several requests of up to thirty seconds.
  connector_connect: { ms: 5 * MINUTE },
  connector_add: { ms: 3 * MINUTE },
  account_refresh: { ms: 3 * MINUTE },
  // Signed out at the service first: up to a minute for each account.
  account_remove: { ms: 3 * MINUTE },
  connector_remove: { ms: 5 * MINUTE },

  // Pieces of a file, each small; on a slow link they queue behind each other.
  upload_piece: { ms: MINUTE, progress: true },
  upload_chunk: { ms: MINUTE, progress: true },
  upload_finish: { ms: 3 * MINUTE },
  write_temp_file: { ms: 2 * MINUTE, progress: true },
  read_file_range: { ms: MINUTE, progress: true },
  search_files: { ms: 2 * MINUTE },
  // Walks the whole folder when git can't list it.
  list_project_files: { ms: 2 * MINUTE },
};

/** The deadline for `method`, or null when the app waits as long as it takes. */
export function deadlineFor(method: string): Deadline | null {
  return method in DEADLINES ? (DEADLINES[method] ?? null) : DEFAULT_DEADLINE;
}

/**
 * A call the app stopped waiting for. Not `EnvDown`: the machine is up, it did
 * not answer this. Its name stays `Error`: dialogs show `String(error)` with
 * that prefix cut, and the person reads the message alone.
 */
export class CallTimeout extends Error {
  constructor(readonly method: string) {
    super("This is taking longer than expected, so the wait was stopped. It may still finish; check again in a moment.");
  }
}
