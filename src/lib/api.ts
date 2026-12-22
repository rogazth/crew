import { client } from "./client";
import { envsOf, focusEnv, keptSessions, linkOf, LOCAL, machineOfSession, RAIL_ORDER } from "./client/registry";
import { open } from "./host";
import { base64OfFile, CHUNK, extensionFor, fileSource, retried, upload } from "./upload";
import type { RoutineRow, ScheduledRoutine } from "./routines";
import type { LinkPreview } from "./linkPreview";
import type {
  GithubAsk,
  GithubRepo,
  GithubRepos,
  GithubSearchAsk,
  GithubStatus,
  BuiltinConnector,
  CentralRepo,
  CentralSources,
  CentralWorkspaceCreate,
  VaultJoin,
  VaultMinted,
  VaultMoveOpened,
  VaultMoveSealed,
  VaultMoveSettled,
  VaultStatus,
  BackgroundList,
  BackgroundOutput,
  BotRules,
  BotRulesSave,
  ConfirmState,
  WorkspaceProfile,
  WorkspaceProfileSave,
  RepoInspected,
  RepoSource,
  WorkspacePreview,
  WorkspacePreviewAsk,
  WorkspaceBringIn,
  WorkspaceRepo,
  WorkspaceIcon,
  WorkspaceIconSet,
  BrowserLeases,
  Connector,
  ConnectorAccount,
  ConnectorAdd,
  ConnectorConnect,
  CookieRead,
  CookieSource,
  DirListing,
  FileSearchResult,
  FolderEntry,
  HistoryEntry,
  HistoryList,
  ListedModel,
  LogChunk,
  MailboxDispose,
  MachineInfo,
  MachineSample,
  McpSignIn,
  McpStatus,
  MessagePage,
  NodeStatus,
  PageSnapshot,
  Process,
  ProcessSpec,
  ProviderJob,
  ProviderJobAction,
  ProviderJobMethod,
  ProviderLoginCommand,
  AgentAccount,
  ProviderLoginEvent,
  ProviderLoginFlow,
  ProviderInventory,
  ProviderServerRef,
  ProviderSignInStatus,
  ProviderSignIn,
  ProviderStatus,
  RegistryMatched,
  RegistryServer,
  RegistryStatus,
  RemoteEnv,
  SearchFiles,
  SearchHit,
  SearchQuery,
  SignIn,
  ThreadLetter,
  ThreadMessagesRequest,
  ThreadPage,
  ThreadPair,
  ToolSet,
  TurnStarted,
  UsageSnapshot,
  Greet,
} from "./protocol";
import type { Autonomy, ProjectFile, Session, SessionKind, SessionStatus, Workspace, Worktree } from "./types";

/** Up to here a file travels in one message. */
const SINGLE_CALL = CHUNK;

/** Native picker. No filters: any document the agent can read. */
export async function pickFiles(): Promise<string[]> {
  const picked = await open({ multiple: true, directory: false });
  if (picked == null) return [];
  return Array.isArray(picked) ? picked : [picked];
}

export const listWorkspaces = (): Promise<Workspace[]> => client.request("workspace_list");

/** Home, on this Mac: a workspace like any other, made in a folder of its own the first time it is asked for. */
export const homeWorkspace = (): Promise<Workspace> => client.request("workspace_home");

/**
 * A workspace in a folder of its own on `envId` (this Mac when omitted), with the repositories to clone or folders
 * to copy into it.
 */
export const createNewWorkspace = (name: string, repos: RepoSource[], envId = "local"): Promise<Workspace> =>
  client.request("workspace_create_new", { name, repos }, envId);

/** What Central needs to know of each repository picked on this Mac: its address, or that it is only here. */
export const centralSources = (repos: RepoSource[]): Promise<CentralRepo[]> =>
  client.request("central_sources", { repos } satisfies CentralSources, LOCAL);

/** A workspace in the list every machine shares, on the machine that keeps it. No machine has a folder for it yet. */
export const createCentralWorkspace = (centralEnv: string, name: string, repos: CentralRepo[]): Promise<Workspace> =>
  client.request("central_workspace_create", { name, repos } satisfies CentralWorkspaceCreate, centralEnv);

/** Where a new workspace on `envId` would go, and the name each of `repos` would be saved under there. */
export const previewWorkspace = (name: string, repos: RepoSource[], envId = "local"): Promise<WorkspacePreview> =>
  client.request("workspace_root_preview", { name, repos } satisfies WorkspacePreviewAsk, envId);

/** What an address or a folder would be added as, without adding it. */
export const inspectRepo = (source: RepoSource, envId = "local"): Promise<RepoInspected> =>
  client.request("workspace_repo_inspect", source, envId);

/**
 * Copies the folders a workspace from before still links to into it (all, or `key`'s), in the background:
 * `workspace-changed` says how each went. Returns the keys being copied.
 */
export const bringIn = (id: string, key?: string): Promise<string[]> =>
  client.request("workspace_bring_in", { id, ...(key ? { key } : {}) } satisfies WorkspaceBringIn);

/** An address is cloned and a folder copied in the background: `workspace-changed` says when it is done. */
export const addRepo = (id: string, source: RepoSource): Promise<WorkspaceRepo> =>
  client.request("workspace_repo_add", { id, ...source });

/** Takes it out of the workspace; the folder stays on disk. */
export const removeRepo = (id: string, key: string): Promise<void> => client.request("workspace_repo_remove", { id, key });

/**
 * Whether GitHub CLI on the workspace's machine can list the person's repositories. With no workspace (one being
 * made), on `envId`, this Mac when omitted.
 */
export const githubStatus = (workspaceId?: string, refresh = false, envId?: string): Promise<GithubStatus> =>
  client.request("github_status", { ...(workspaceId ? { workspaceId } : {}), refresh } satisfies GithubAsk, workspaceId ? undefined : envId);

/** The person's repositories and their organizations', with the owners that couldn't be listed. */
export const githubRepos = (workspaceId?: string, refresh = false, envId?: string): Promise<GithubRepos> =>
  client.request("github_repos", { ...(workspaceId ? { workspaceId } : {}), refresh } satisfies GithubAsk, workspaceId ? undefined : envId);

/** Repositories across GitHub that match `query`. */
export const githubSearch = (query: string, workspaceId?: string, envId?: string): Promise<GithubRepo[]> =>
  client.request("github_search", { ...(workspaceId ? { workspaceId } : {}), query } satisfies GithubSearchAsk, workspaceId ? undefined : envId);

/** Tries a clone or a copy that failed again. */
/** The workspace's folder and repositories on `envId`, made if they aren't there. Asked again, only what failed is tried. */
export const prepareWorkspace = (id: string, envId: string): Promise<Workspace> =>
  client.request("workspace_prepare", { id }, envId);

export const retryRepo = (id: string, key: string): Promise<WorkspaceRepo> => client.request("workspace_repo_retry", { id, key });

export const listWorktrees = (path: string, envId: string): Promise<Worktree[]> =>
  client.request("worktree_list", { path }, envId);

/** A new worktree for `branch`, beside the repo in crew's folder; the branch is made if it does not exist. */
export const addWorktree = (path: string, branch: string, envId: string): Promise<Worktree> =>
  client.request("worktree_add", { path, branch }, envId);

/**
 * Refuses the main checkout, and uncommitted work or a lock unless forced. Its sessions go with it.
 * `repo` is the workspace's checkout, where git runs when the worktree's own folder is gone.
 */
export const removeWorktree = (repo: string, path: string, force: boolean, envId: string): Promise<void> =>
  client.request("worktree_remove", { path, repo, force }, envId);

export const renameWorkspace = (id: string, name: string): Promise<void> =>
  client.request("workspace_rename", { id, name });

export const deleteWorkspace = (id: string): Promise<void> =>
  client.request("workspace_delete", { id });

export const getActiveWorkspace = (): Promise<string | null> =>
  client.request("active_workspace_get");

export const setActiveWorkspace = (id: string | null): Promise<void> =>
  client.request("active_workspace_set", { id });

export const getSession = (id: string): Promise<Session | null> => client.request("session_get", { id });

/** The sessions a workspace has on one machine. */
export const listSessionsOn = (workspaceId: string, envId: string): Promise<Session[]> =>
  client.request("session_list", { workspaceId }, envId);

/** Every session of a workspace, from each machine that has it; one that can't answer has the ones last heard of. */
export async function listSessions(workspaceId: string): Promise<Session[]> {
  const envs = envsOf(workspaceId);
  if (envs.length < 2) return client.request("session_list", { workspaceId });
  const lists = await Promise.all(
    envs.map((env) =>
      env !== LOCAL && linkOf(env)?.status !== "online"
        ? keptSessions(env, workspaceId)
        : listSessionsOn(workspaceId, env).catch((error: unknown) => {
            if (env === LOCAL) throw error;
            return keptSessions(env, workspaceId);
          }),
    ),
  );
  return lists.flat();
}

export const createSession = (
  workspaceId: string,
  kind: SessionKind,
  input: {
    name: string;
    provider: string;
    model: string;
    /** Left out, the CLI's own. */
    effort?: string;
    /** Codex's service tier. Left out, the CLI's own. */
    serviceTier?: string;
    description: string;
    autonomy: Autonomy;
    worktree?: string | null;
    /** A bot the user just made speaks first. */
    greet?: Greet;
  },
  envId?: string,
): Promise<Session> => client.request("session_create", { workspaceId, kind, ...input }, envId);

/** The composer's chips: model, effort, service tier and access. Every window hears it as `session-updated`. */
export const setSessionOptions = (
  id: string,
  input: { model: string; effort: string; serviceTier: string; autonomy: Autonomy },
): Promise<void> => client.request("session_set_options", { id, ...input });

/** A session nobody has talked to yet moves to another provider's CLI; the daemon lets go of the one it kept. */
export const switchSessionProvider = (
  id: string,
  input: { provider: string; model: string; effort: string; serviceTier: string; autonomy: Autonomy },
): Promise<void> => client.request("session_switch_provider", { id, ...input });

export const updateSession = (
  id: string,
  input: {
    name: string;
    provider: string;
    model: string;
    description: string;
    notifications: boolean;
    autonomy: Autonomy;
  },
): Promise<void> => client.request("session_update", { id, ...input });

/** The user's answer to a confirmation card in a session's chat: `apply` makes the change, otherwise it is discarded. Says how it ended. */
export const confirmAnswer = (input: { sessionId: string; confirmId: string; apply: boolean }): Promise<ConfirmState> =>
  client.request("confirm_answer", input);

/** A bot's rules: the user's decisions about how it works, each by id. */
export const getBotRules = (id: string): Promise<BotRules> => client.request("bot_rules_get", { id });

/**
 * The user's edit of a bot's rules, by id: what the bot wrote meanwhile is
 * another rule and stays. Applied whole or not at all.
 */
export const saveBotRules = (id: string, changes: Omit<BotRulesSave, "id">): Promise<BotRules> =>
  client.request("bot_rules_save", { id, ...changes });

// TODO: remove before release, temporary for testing the overnight tidy.
/** Tidies the bot's memory now. Rejects when there is nothing new since the last run. */
export const botDreamRun = (botId: string): Promise<null> => client.request("bot_dream_run", { botId });

/** What the user wrote about a workspace for every session and bot in it: its description and its rules. */
export const getWorkspaceProfile = (id: string): Promise<WorkspaceProfile> => client.request("workspace_profile_get", { id });

/** The user's edit of a workspace's profile: the description when given, the rules by id (`w3`). */
export const saveWorkspaceProfile = (id: string, changes: Omit<WorkspaceProfileSave, "id">): Promise<WorkspaceProfile> =>
  client.request("workspace_profile_save", { id, ...changes });

/**
 * A workspace's icon, from the daemon that holds it, which looks in its repo:
 * again now with `look`, else once what it found is old. `choices` adds what
 * there is to pick from, for its settings.
 */
export const getWorkspaceIcon = (id: string, opts: { look?: boolean; choices?: boolean; have?: string } = {}): Promise<WorkspaceIcon> =>
  client.request("workspace_icon_get", { id, ...opts });

/** The user's choice of icon: a repo file by `path`, or an `upload` kept in the daemon's data dir. */
export const setWorkspaceIcon = (id: string, choice: Omit<WorkspaceIconSet, "id">): Promise<WorkspaceIcon> =>
  client.request("workspace_icon_set", { id, ...choice });

export const renameSession = (id: string, name: string): Promise<void> =>
  client.request("session_rename", { id, name });

export const deleteSession = (id: string): Promise<void> =>
  client.request("session_delete", { id });

/** How many sessions a retention of `days` would delete now. */
export const staleSessions = (days: number): Promise<number> => client.request("sessions_stale", { days });

/** Deletes them; every window hears `sessions-deleted`. */
export const expireSessions = (days: number): Promise<string[]> => client.request("sessions_expire", { days });

/** An unnamed terminal nothing was said in: closing its tab can delete it. */
export const isSessionDisposable = (id: string): Promise<boolean> =>
  client.request("session_is_disposable", { id });

export const setSessionStatus = (id: string, status: SessionStatus): Promise<void> =>
  client.request("session_set_status", { id, status });

export const markSessionRead = (id: string): Promise<void> =>
  client.request("session_mark_read", { id });

/**
 * The user has read the session up to `cursor` (its last event when left
 * out); never moves back. Answers the row; every window hears `session-updated`.
 */
export const markSessionSeen = (id: string, cursor?: number): Promise<Session | null> =>
  client.request("session_mark_seen", { id, ...(cursor === undefined ? {} : { cursor }) });

/** The pairs a session's Conversations menu lists, newest first. */
export const threadPairs = (sessionId: string): Promise<ThreadPair[]> =>
  client.request("thread_pairs", { sessionId });

/**
 * One pair's letters, both ways, oldest first. `""` or `"user"` is the user.
 * `before` is a letter id: the page ends just before it; `more` says older ones exist.
 * `sessionId` is the chat asking, which routes the call to its daemon.
 */
export const threadMessages = (params: ThreadMessagesRequest): Promise<ThreadPage> =>
  client.request("thread_messages", params);

/**
 * What waits in a session's box, and what a turn took and has not finished
 * (a claimed one may already be in the transcript: match `letterId`). The
 * window hears `mailbox-changed` when it moves.
 */
export const mailboxPending = (sessionId: string): Promise<ThreadLetter[]> =>
  client.request("mailbox_pending", { sessionId });

/**
 * The end of a background command's output: asked of the CLI while its turn
 * runs, the last read once it is gone.
 */
export const backgroundOutput = (sessionId: string, id: string): Promise<BackgroundOutput> =>
  client.request("background_output", { sessionId, id });

/** Stops one background command of a turn Crew drives. */
export const backgroundStop = (sessionId: string, id: string): Promise<void> =>
  client.request("background_stop", { sessionId, id });

/**
 * Clears a session's finished background entries from its list: the named
 * ones, or every finished one when `ids` is absent. A running one stays.
 * `hide` is the keys of the ended Crew children and process runs to leave off
 * the panel too: the daemon keeps them with the session and tells every window.
 */
export const backgroundClear = (sessionId: string, ids?: string[], hide?: string[]): Promise<void> =>
  client.request("background_clear", { sessionId, ids, hide });

/** What a session has running in the background now, fresh from the daemon. */
export const backgroundList = (sessionId: string): Promise<BackgroundList> =>
  client.request("background_list", { sessionId });

/**
 * What the user does to sign in to one of a session's MCP servers: a page for
 * the browser, or a command for a terminal tab. The provider keeps the token.
 */
export const mcpLogin = (sessionId: string, name: string): Promise<McpSignIn> =>
  client.request("mcp_login", { sessionId, name });

/** Has the session's provider connect one MCP server again. Answers the servers as they stand after. */
export const mcpReconnect = (sessionId: string, name: string): Promise<McpStatus> =>
  client.request("mcp_reconnect", { sessionId, name });

/** Claude only: switches one of a live session's servers on or off, now. Answers the servers as they stand after. */

/**
 * Restarts a session's CLI where it left off: the next message resumes it.
 * The daemon refuses while a turn runs, and while background work runs unless
 * `force` says it may stop with the CLI.
 */
export const sessionRestart = (sessionId: string, force = false): Promise<void> =>
  client.request("session_restart", force ? { sessionId, force } : { sessionId });

/** Restarts the session's CLI after the provider's login, with the note that says so; a turn the login interrupted goes again. */
export const sessionSignedIn = (sessionId: string): Promise<void> => client.request("session_restart", { sessionId, signedIn: true });

export const turnStart = (params: {
  sessionId: string;
  cwd: string;
  text: string;
  files?: unknown;
  mentions?: string[];
  command?: string;
  skills?: string[];
  hidden?: boolean;
  fresh?: boolean;
  nonce?: string;
  mode?: "auto" | "steer" | "queue";
}): Promise<TurnStarted> => client.request("turn_start", params);

/** Drops a message of the user's that still waits, unread. */
export const mailboxDispose = (params: MailboxDispose): Promise<void> => client.request("mailbox_dispose", params);

/** The last blocks of a transcript. `beforePos` pages towards the start. */
export const transcriptTail = (params: {
  sessionId: string;
  limit?: number;
  beforePos?: number;
}): Promise<MessagePage> => client.request("transcript_tail", params);

export const turnStop = (sessionId: string): Promise<void> =>
  client.request("turn_stop", { sessionId });

/** A session paused after too many automatic turns listens to its letters again. */
export const sessionResume = (sessionId: string): Promise<void> => client.request("session_resume", { sessionId });

export const turnRespond = (
  sessionId: string,
  requestId: number,
  decision: "allow" | "always" | "deny",
): Promise<void> => client.request("turn_respond", { sessionId, requestId, decision });

export const turnAnswer = (
  sessionId: string,
  requestId: number,
  answers: { [key in string]: string } | null,
): Promise<void> => client.request("turn_answer", { sessionId, requestId, answers });

export const listSessionRoutines = (sessionId: string): Promise<RoutineRow[]> =>
  client.request("routine_list_for_session", { sessionId });

export const listRoutines = (): Promise<ScheduledRoutine[]> => client.request("routine_list");

/** Fire one routine now. The daemon runs it exactly as it runs a due one. */
export const runRoutineNow = (routineId: string): Promise<void> =>
  client.request("routine_run_now", { routineId });

export const upsertRoutine = (input: {
  id?: string;
  sessionId: string;
  name: string;
  enabled: boolean;
  prompt: string;
  schedule: string;
  nextRunAt: number | null;
  createdBy?: string;
}): Promise<RoutineRow> => client.request("routine_upsert", { id: null, ...input });

export const deleteRoutine = (id: string): Promise<void> => client.request("routine_delete", { id });



export const stateGet = (key: string): Promise<string | null> => client.request("state_get", { key });

export const stateSet = (key: string, value: string): Promise<void> =>
  client.request("state_set", { key, value });

/** The state keys that start with `prefix`. A daemon without the call rejects. */
export const stateKeys = (prefix: string): Promise<string[]> => client.request("state_keys", { prefix });

export const stateDelete = (key: string): Promise<void> => client.request("state_delete", { key });

/** Each machine keeps the order of its own. */
export async function reorderSessions(ids: string[]): Promise<void> {
  const byMachine = new Map<string, string[]>();
  for (const id of ids) {
    const env = machineOfSession(id) ?? LOCAL;
    byMachine.set(env, [...(byMachine.get(env) ?? []), id]);
  }
  await Promise.all([...byMachine].map(([env, mine]) => client.request("session_reorder", { ids: mine }, env)));
}

export async function reorderWorkspaces(ids: string[]): Promise<void> {
  await stateSet(RAIL_ORDER, JSON.stringify(ids));
  const localIds = ids.filter((id) => envsOf(id).includes(LOCAL));
  if (localIds.length > 0) await client.request("workspace_reorder", { ids: localIds });
}

export const listProjectFiles = (cwd: string, envId: string): Promise<ProjectFile[]> =>
  client.request("list_project_files", { cwd }, envId);

/** One folder for the explorer: everything on disk, with what git ignores marked. */
export const listFolder = (path: string, envId: string): Promise<FolderEntry[]> =>
  client.request("list_folder", { path }, envId);

/** A newer search in the same folder cancels this one, which answers with what it had. */
export const searchFiles = (request: SearchFiles, envId: string): Promise<FileSearchResult> =>
  client.request("search_files", request, envId);

/** Blocks whose text matches, from the daemon's full-text index. */
export const searchMessages = (query: SearchQuery): Promise<SearchHit[]> => client.request("messages_search", query);

export const readTextFile = (path: string, envId: string): Promise<string> =>
  client.request("read_text_file", { path }, envId);

export const writeTextFile = (path: string, contents: string, envId: string): Promise<void> =>
  client.request("write_text_file", { path, contents }, envId);

export const pathExists = (path: string, envId: string): Promise<boolean> =>
  client.request("path_exists", { path }, envId);

/** True only for a file: a directory, or nothing at all, is false. */
export const pathIsFile = (path: string, envId: string): Promise<boolean> => client.request("path_is_file", { path }, envId);

/** The subset of `names` found on the user's PATH. */
export const installedBinaries = (names: string[], envId?: string): Promise<string[]> =>
  client.request("agent_installed", { names }, envId);

/** The models the provider's CLI lists for this account; empty when it lists none. */
export const listedModels = (provider: string): Promise<ListedModel[]> =>
  client.request("agent_models", { provider });

export const readFileBase64 = (path: string, envId: string): Promise<{ mime: string; data: string }> =>
  client.request("read_file_base64", { path }, envId);

/** Clipboard and drops have no path yet. On a remote workspace the bytes land on that machine. */
export async function writeTempFile(
  file: File,
  envId = focusEnv(),
  onProgress?: (sent: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const extension = extensionFor(file.name, file.type);
  // A small one is a single call, which a daemon from before pieces still answers.
  if (file.size <= SINGLE_CALL) {
    signal?.throwIfAborted();
    const base64Contents = await base64OfFile(file);
    const path = await retried(() => client.request<string>("write_temp_file", { extension, base64Contents }, envId), signal);
    onProgress?.(file.size);
    return path;
  }
  return upload(fileSource(file), envId, extension, onProgress, signal);
}

/** A new file at `path`, parent folders included. Fails rather than overwrite. */
export async function createFile(path: string, file: File, envId: string): Promise<void> {
  return client.request("create_file_base64", { path, base64Contents: await base64OfFile(file) }, envId);
}

/** A committed main-frame navigation. The daemon drops anything that is not http(s). */
export const browserHistoryVisit = (url: string, title: string, workspaceId?: string): Promise<void> =>
  client.request("browser_history_visit", { url, title, workspaceId });

/** A title that arrived after its visit. It never counts as one. */
export const browserHistoryTitle = (url: string, title: string): Promise<void> =>
  client.request("browser_history_title", { url, title });

/** Address-bar suggestions, best first. Empty text answers the most recent. */
export const browserHistorySuggest = (text: string, limit: number): Promise<HistoryEntry[]> =>
  client.request("browser_history_suggest", { text, limit });

/** The History page, newest first. `before` is the last shown row's `lastVisitedAt`. */
export const browserHistoryList = (params: HistoryList): Promise<HistoryEntry[]> =>
  client.request("browser_history_list", params);

export const browserHistoryDelete = (urlKey: string): Promise<void> =>
  client.request("browser_history_delete", { urlKey });

/** `since` clears from that moment on; without it, everything goes. */
export const browserHistoryClear = (since?: number): Promise<void> =>
  client.request("browser_history_clear", { since });

/** Browser profiles on this Mac whose cookies can be imported. */
export const browserCookieSources = (): Promise<CookieSource[]> => client.request("browser_cookie_sources", {});

/** Decrypts one profile's cookies. macOS asks for keychain access first. */
export const browserCookiesRead = (sourceId: string): Promise<CookieRead> =>
  client.request("browser_cookies_read", { sourceId });

export const browserPageSave = (pageId: string, entriesJson: string, activeIndex: number): Promise<void> =>
  client.request("browser_page_save", { pageId, entriesJson, activeIndex });

export const browserPageGet = (pageId: string): Promise<PageSnapshot | null> =>
  client.request("browser_page_get", { pageId });

export const browserPageDelete = (pageId: string): Promise<void> =>
  client.request("browser_page_delete", { pageId });

/** The MCP Registry, from this Mac's copy. Empty text answers the featured servers, in their order. */
export const registrySearch = (text: string, limit: number): Promise<RegistryServer[]> =>
  client.request("registry_search", { text, limit });

/** How far this Mac's copy of the MCP Registry is. */
export const registryStatus = (): Promise<RegistryStatus> => client.request("registry_status", {});
/** The registry servers some URLs are, from this Mac's copy of the registry. */
export const registryMatch = (urls: string[]): Promise<RegistryMatched[]> => client.request("registry_match", { urls });

/** What a web page says about itself, read by this Mac's daemon for a link's hover card; null when it says nothing. */
export const linkPreview = (url: string): Promise<LinkPreview | null> => client.request("link_preview", { url });

/*
 * Crew's connectors, kept by the vault: this Mac's daemon, or the machine the
 * window made the vault (`setVaultEnv`). Every call about them goes there.
 */

let vaultEnv: string = LOCAL;
/** Where the connectors' calls go from now on. */
export function setVaultEnv(envId: string) {
  vaultEnv = envId;
}
export const getVaultEnv = () => vaultEnv;

export const connectorsList = (): Promise<Connector[]> => client.request("connectors_list", {}, vaultEnv);

/** The connectors Crew builds in (Google's apps), installed or not. */
export const builtinList = (): Promise<BuiltinConnector[]> => client.request("builtin_list", {}, vaultEnv);

/** Installs a registry server by its name, or a server by URL. */
export const connectorAdd = (add: ConnectorAdd): Promise<Connector> => client.request("connector_add", add, vaultEnv);

/** Signs every account out and removes the connector. */
export const connectorRemove = (connectorId: string): Promise<null> => client.request("connector_remove", { connectorId }, vaultEnv);

/** Starts a sign-in: a new account without `accountId`, that one again with it. */
export const connectorConnect = (connect: ConnectorConnect): Promise<SignIn> =>
  client.request("connector_connect", connect, vaultEnv);

/** The sign-in's redirect, whole, as Crew caught it; answers the account, connected, its tools listed. */
export const vaultCallback = (state: string, url: string): Promise<ConnectorAccount> =>
  client.request("vault_callback", { state, url }, vaultEnv);

/** The sign-in's page closed, or the person gave up, before the redirect came. */
export const signInCancel = (state: string): Promise<null> => client.request("sign_in_cancel", { state }, vaultEnv);

export const accountRename = (accountId: string, label: string): Promise<null> =>
  client.request("account_rename", { accountId, label }, vaultEnv);

/** Revokes the grant at the service, then deletes the account. */
export const accountRemove = (accountId: string): Promise<null> => client.request("account_remove", { accountId }, vaultEnv);

/** Lists the account's tools again. */
export const accountRefresh = (accountId: string): Promise<ConnectorAccount> =>
  client.request("account_refresh", { accountId }, vaultEnv);

/** Which workspaces an account is for; `null` is every one, those added later too. */
export const accountWorkspacesSet = (accountId: string, workspaces: string[] | null): Promise<null> =>
  client.request("account_workspaces_set", { accountId, workspaces }, vaultEnv);

export const toolSet = (tool: ToolSet): Promise<null> => client.request("tool_set", tool, vaultEnv);

/* The vault between machines (vault_*): each call to the machine named. */

export const vaultStatus = (envId: string): Promise<VaultStatus> => client.request("vault_status", {}, envId);
/** The machines that use `envId` as their Central, each on or off and since when; none on a machine that isn't one. */
export const centralNodes = (envId: string): Promise<NodeStatus[]> => client.request("central_nodes", {}, envId);
/** One of those machines connected, said who it is, or went. */
export const onNodeStatus = (listener: (status: NodeStatus, envId: string) => void): (() => void) =>
  client.on("node-status", (payload, env) => listener(payload as NodeStatus, env ?? LOCAL));
/** A lease token for a machine, from the vault; shown once. */
export const vaultMint = (envId: string, name: string): Promise<VaultMinted> => client.request("vault_mint", { name }, envId);
export const vaultRevoke = (envId: string, machineId: string): Promise<null> => client.request("vault_revoke", { machineId }, envId);
/** This Mac as the vault takes machines on its tailnet address too. */
export const vaultListen = (envId: string, address: string): Promise<null> => client.request("vault_listen", { address }, envId);
export const vaultJoin = (envId: string, join: VaultJoin): Promise<null> => client.request("vault_join", join, envId);
export const vaultLeave = (envId: string): Promise<null> => client.request("vault_leave", {}, envId);
/** The vault's config, for a new vault to start from. It holds no grant. */
export const vaultConfig = (envId: string): Promise<unknown> => client.request("vault_config", {}, envId);
/** `envId` becomes the vault with nothing signed in: every account signs in again there. */
export const vaultStart = (envId: string, config: unknown): Promise<null> => client.request("vault_start", { config }, envId);
/** `envId` is no longer the vault: it deletes its grants, given back to their services first with `revoke`. */
export const vaultRetire = (envId: string, revoke: boolean): Promise<{ grants: number }> => client.request("vault_retire", { revoke }, envId);

/*
 * The accounts going from one vault to the next (vault_move_*). The window only
 * carries them, sealed to a key of the new one: it can't read them.
 */

/** The new vault's key for one move, and the accounts it is signed in to already. */
export const vaultMoveOpen = (envId: string): Promise<VaultMoveOpened> => client.request("vault_move_open", {}, envId);
/** The old vault stops using its accounts and seals them, but for those in `skip`. */
export const vaultMoveSeal = (envId: string, move: { key: string; to: string; skip: string[] }): Promise<VaultMoveSealed> =>
  client.request("vault_move_seal", move, envId);
/** The new vault stores them. `from` is the old one's id. `late`: it is the vault already, and they were on hold. */
export const vaultMoveLand = (envId: string, move: { key: string; bundle: string; from: string; late: boolean }): Promise<VaultMoveSettled> =>
  client.request("vault_move_land", move, envId);
/** Whether the accounts sealed to `key` landed. If not, they no longer can. */
export const vaultMoveSettle = (envId: string, key: string): Promise<VaultMoveSettled> => client.request("vault_move_settle", { key }, envId);
/** They landed, and `receipt` proves it: the old vault deletes its own. */
export const vaultMoveDone = (envId: string, receipt: string): Promise<null> => client.request("vault_move_done", { receipt }, envId);
/** They didn't land: the old vault uses its accounts again. */
export const vaultMoveAbort = (envId: string, key: string): Promise<null> => client.request("vault_move_abort", { key }, envId);
/** `envId` becomes the vault while `from`, the old one's id, is off: its accounts wait for it. Asked again, it changes nothing. */
export const vaultMoveWait = (envId: string, move: { config: unknown; from: string; name: string }): Promise<null> => client.request("vault_move_wait", move, envId);
/** The machine of id `from` isn't coming back: the accounts that waited for it ask for a sign-in. */
export const vaultMoveForget = (envId: string, from: string): Promise<null> => client.request("vault_move_forget", { from }, envId);

/*
 * The servers each provider CLI already has, on one machine: every call goes
 * to that machine's daemon, since its CLIs keep their own configs and sign-ins.
 */

/** One list per provider, as last read; `refresh` reads them again, and the new lists arrive as `onProviderServers`. */
export const providerServersList = (envId: string, refresh = false): Promise<ProviderInventory[]> =>
  client.request("provider_servers_list", { refresh }, envId);

/** Leaves a server out of Crew's sessions of that provider, or puts it back. Grok's is the CLI's own disable. */
export const providerServerOff = (envId: string, server: ProviderServerRef, off: boolean): Promise<null> =>
  client.request("provider_server_off", { ...server, off }, envId);

/** Takes a server out of its CLI's own config on that machine. */
export const providerServerRemove = (envId: string, server: ProviderServerRef): Promise<null> =>
  client.request("provider_server_remove", server, envId);

/** Starts a server's sign-in on the machine whose CLI uses it: a page to sign in on, or a command for a terminal. */
export const providerServerSignIn = (envId: string, server: ProviderServerRef): Promise<ProviderSignIn> =>
  client.request("provider_server_sign_in", server, envId);

/** Hands the redirect Crew caught to the machine that started the sign-in. */
export const providerServerCallback = (envId: string, state: string, url: string): Promise<unknown> =>
  client.request("provider_server_callback", { state, url }, envId);

/** The sign-in's page closed, or the person gave up, before the redirect came. */
export const providerServerSignInCancel = (envId: string, state: string): Promise<unknown> =>
  client.request("provider_server_sign_in_cancel", { state }, envId);

/** Whether a sign-in the machine's CLI listens for itself is still waiting, and how it ended. */
export const providerServerSignInStatus = (envId: string, state: string): Promise<ProviderSignInStatus> =>
  client.request("provider_server_sign_in_status", { state }, envId);

/** A machine's every list, whole, each time one changes (`provider-servers`). */
export const onProviderServers = (listener: (inventory: ProviderInventory[], envId: string) => void): (() => void) =>
  client.on("provider-servers", (payload, env) => listener(payload as ProviderInventory[], env ?? LOCAL));

/** Every connector, whole, each time one changes: the vault's list; a machine leasing keeps a copy no one reads. */
export function onConnectors(listener: (connectors: Connector[]) => void): () => void {
  return client.on("connectors", (payload, env) => {
    if ((env ?? LOCAL) === vaultEnv) listener(payload as Connector[]);
  });
}

export const listProcesses = (workspaceId: string, envId?: string): Promise<Process[]> =>
  client.request("process_list", { workspaceId }, envId);

/** From the window, so it is the user's: it never waits for approval. */
export const createProcess = (workspaceId: string, spec: ProcessSpec): Promise<Process> =>
  client.request("process_create", { workspaceId, ...spec });

export const updateProcess = (workspaceId: string, id: string, patch: Partial<ProcessSpec>): Promise<Process> =>
  client.request("process_update", { workspaceId, id, ...patch });

/** What the window does to one run of a command: in a worktree, or the main checkout (null). */
export type RunCommand = "start" | "stop" | "restart" | "resume";

/**
 * Stop waits for the exit, which can take the whole grace period. `env` is
 * the run's own, over the command's; a restart without one keeps the last run's.
 */
export const runCommand = (
  command: RunCommand,
  workspaceId: string,
  id: string,
  worktree: string | null,
  env?: Record<string, string>,
): Promise<Process> =>
  client.request(`process_${command}`, { workspaceId, id, ...(worktree && { worktree }), ...(env && { env }) });

/** Every run stops first; the logs of all of them go too. */
export const deleteProcess = (workspaceId: string, id: string): Promise<null> =>
  client.request("process_delete", { workspaceId, id });

export const reorderProcesses = (workspaceId: string, ids: string[]): Promise<void> =>
  client.request("process_reorder", { workspaceId, ids });

/** The end of the log as written, escapes and all, for a terminal to repaint. */
export const processLogTail = (workspaceId: string, id: string, worktree: string | null): Promise<LogChunk> =>
  client.request("process_log_tail", { workspaceId, id, ...(worktree && { worktree }) });

/** Who drives which browser tab right now. */
export const browserLeasesList = (envId?: string): Promise<BrowserLeases> =>
  client.request("browser_leases_list", {}, envId);

/** The workspace of a strip: its key is the workspace id, or `<workspace>@<worktree path>`. */
const workspaceOfStrip = (context: string): string => context.split("@")[0] ?? context;

/** Takes a tab back from the agent driving it, on the daemon of the tab's workspace. */
export const browserLeaseRelease = (tab: string, context: string, envId?: string): Promise<void> =>
  client.request("browser_lease_release", { tab, workspaceId: workspaceOfStrip(context) }, envId);

/** The user closed a tab: its lease goes, and no agent's next call brings it back. */
export const browserTabClosed = (tab: string, context: string, envId?: string): Promise<void> =>
  client.request("browser_tab_closed", { tab, workspaceId: workspaceOfStrip(context) }, envId);

export const listRemotes = (): Promise<RemoteEnv[]> => client.request("remote_list");

export const upsertRemote = (env: RemoteEnv): Promise<RemoteEnv> => client.request("remote_upsert", env);

export const deleteRemoteRecord = (id: string): Promise<void> => client.request("remote_delete", { id });

export const listDir = (envId: string, path: string): Promise<DirListing> =>
  client.request("dir_list", { path }, envId);

/** Makes the folder at `path` on `envId`, and any missing above it; answers its absolute path. */
export const createDir = (envId: string, path: string): Promise<string> => client.request("dir_create", { path }, envId);

/**
 * The agent CLIs on one machine, as that machine's daemon sees them: path,
 * version, newest release and account. `refresh` skips the daemon's caches;
 * `providers` asks about those ids only.
 */
export const providerStatus = (envId: string, refresh = false, providers?: string[]): Promise<ProviderStatus[]> =>
  client.request("provider_status", providers ? { refresh, providers } : { refresh }, envId);

/**
 * Starts a job on that machine's CLI (install, update, reinstall, uninstall,
 * logout). Without `method`, an update uses the CLI's own updater and the rest
 * follow how the CLI got there. One job per provider at a time: a second start
 * rejects. Progress arrives as `onProviderJob` events.
 */
export const providerJobStart = (
  envId: string,
  provider: string,
  action: ProviderJobAction,
  method?: ProviderJobMethod,
): Promise<ProviderJob> =>
  client.request("provider_job_start", method ? { provider, action, method } : { provider, action }, envId);

/** Kills the job's process group; it ends as `cancelled`. */
export const providerJobCancel = (envId: string, id: string): Promise<void> =>
  client.request("provider_job_cancel", { id }, envId);

/** Running jobs and the last few finished ones, oldest first. */
export const providerJobList = (envId: string): Promise<ProviderJob[]> => client.request("provider_job_list", {}, envId);

/** Told with the whole job each time it changes (`provider-job`). */
export const onProviderJob = (listener: (job: ProviderJob, envId: string) => void): (() => void) =>
  client.on("provider-job", (payload, env) => listener(payload as ProviderJob, env));

/** What to run in a terminal tab on that machine to sign in (`login`) or out (`logout`) by hand; `account` names one Crew added. */
export const providerLogin = (envId: string, provider: string, account?: string): Promise<ProviderLoginCommand> =>
  client.request("provider_login", account ? { provider, account } : { provider }, envId);

/** A provider's accounts on that machine, the default first, each with who it is signed in as. */
export const providerAccounts = (envId: string, provider: string, refresh = false): Promise<AgentAccount[]> =>
  client.request("provider_accounts", { provider, refresh }, envId);

/**
 * Signs a new account in, in a config folder wholly its own: it is added,
 * named "Claude Code N", once the sign-in succeeds; given up, nothing is left.
 */
export const addProviderAccount = (envId: string, provider: string): Promise<ProviderLoginFlow> =>
  client.request("provider_account_create", { provider, sameMachine: envId === LOCAL }, envId);

/** Renames an account; `own` names the CLI's own. */
export const renameProviderAccount = (envId: string, provider: string, id: string, name: string): Promise<void> =>
  client.request("provider_account_rename", { provider, id, name }, envId);

/** The account workspaces that picked none run on. */
export const setDefaultProviderAccount = (envId: string, provider: string, id: string): Promise<void> =>
  client.request("provider_account_default", { provider, id }, envId);

/** Forgets the account; its workspaces go back to the default and its folder stays on disk. */
export const removeProviderAccount = (envId: string, id: string): Promise<void> =>
  client.request("provider_account_remove", { id }, envId);

export const logoutProviderAccount = (envId: string, id: string): Promise<void> =>
  client.request("provider_account_logout", { id }, envId);

/** The account a workspace's sessions run on (`own` for the CLI's own); `null` follows the default. */
export const setWorkspaceAccount = (envId: string, workspaceId: string, provider: string, accountId: string | null): Promise<void> =>
  client.request("workspace_account_set", accountId ? { workspaceId, provider, accountId } : { workspaceId, provider }, envId);

/**
 * Starts an in-app sign-in, the CLI's login run by the machine: Claude's
 * `auth login` for `account` (the CLI's own without one), Codex's and Grok's.
 * On this Mac the CLI hears its own redirect; on another machine Claude takes
 * a pasted code (`providerLoginCode`), and Codex and Grok show a device code.
 * `sessionId`, the chat whose turn stopped on the login: it signs in to that
 * chat's account and the chat goes on once it is done. Its end arrives as `onProviderLogin`.
 */
export const providerLoginStart = (envId: string, provider: string, account?: string, sessionId?: string): Promise<ProviderLoginFlow> =>
  client.request(
    "provider_login_start",
    { provider, sameMachine: envId === LOCAL, ...(account && { account }), ...(sessionId && { sessionId }) },
    envId,
  );

/** The code a Claude sign-in page showed. */
export const providerLoginCode = (envId: string, loginId: string, code: string): Promise<void> =>
  client.request("provider_login_code", { loginId, code }, envId);

export const providerLoginCancel = (envId: string, loginId: string): Promise<boolean> =>
  client.request("provider_login_cancel", { loginId }, envId);

/** Told how a device-code sign-in ended (`provider-login`): done, failed or cancelled. */
export const onProviderLogin = (listener: (event: ProviderLoginEvent, envId: string) => void): (() => void) =>
  client.on("provider-login", (payload, env) => listener(payload as ProviderLoginEvent, env));

/** The install method last chosen for a provider on a machine, kept with `stateSet`. */
export const providerMethodKey = (envId: string, provider: string): string => `providerMethod.${envId}.${provider}`;

export const machineInfo = (envId: string): Promise<MachineInfo> => client.request("daemon_info", {}, envId);

/** The daemon's CPU and memory samples, oldest first (about every 30 s, for about 2 h); `since` is a time in ms. */
export const machineMetrics = (envId: string, since?: number): Promise<MachineSample[]> =>
  client.request("machine_metrics", since === undefined ? {} : { since }, envId);

export { ackPty, attachPty, killPty, onPtyExit, reattachPty, resizePty, spawnPty, writePty } from "./pty";

/**
 * What each provider account on a machine has spent of its plan, and a week of
 * history. `refresh` asks the CLIs again first; `envId` names the machine
 * (the focused one by default). Two machines may report the same account:
 * `PlanUsage.account` is what to dedupe them on.
 */
export const usageRead = (refresh = false, envId?: string): Promise<UsageSnapshot> =>
  client.request("usage_read", { refresh }, envId);

/** Told with a machine's whole snapshot each time one of its readings changes (`usage-changed`). */
export const onUsageChanged = (listener: (snapshot: UsageSnapshot, envId: string) => void): (() => void) =>
  client.on("usage-changed", (payload, env) => listener(payload as UsageSnapshot, env));

/** Who is waiting to use the person's browser, and who may, on one machine. */
export const browserAccessList = (envId?: string): Promise<import("./protocol").BrowserAccess> =>
  client.request("browser_access_list", {}, envId);

/** Yes or no to one request, on the machine that asked; rejects once it is no longer waiting. */
export const browserAccessAnswer = (requestId: string, allow: boolean, envId?: string): Promise<void> =>
  client.request("browser_access_answer", { requestId, allow }, envId);

/** Stops the agent on a tab: its lease goes, and it may not use the tab again until let in. */
export const browserTabStop = (tab: string, context: string, envId?: string): Promise<void> =>
  client.request("browser_tab_stop", { tab, workspaceId: workspaceOfStrip(context) }, envId);

/** The person takes the tab from the agent holding it; false when nobody holds it. */
export const browserTabTakeControl = (tab: string, context: string, envId?: string): Promise<boolean> =>
  client.request("browser_tab_take_control", { tab, workspaceId: workspaceOfStrip(context) }, envId);

/** The person hands the tab back to the agent. */
export const browserTabHandBack = (tab: string, context: string, envId?: string): Promise<boolean> =>
  client.request("browser_tab_hand_back", { tab, workspaceId: workspaceOfStrip(context) }, envId);

/** The pages agents have open in their own browser on one machine. */
export const agentBrowserTabs = (envId?: string): Promise<import("./protocol").AgentBrowserTabs> =>
  client.request("agent_browser_tabs", {}, envId);

/** What one of those pages shows now, as a small JPEG; reading it never disturbs the agent. */
export const agentBrowserPreview = (tab: string, envId?: string): Promise<import("./protocol").AgentBrowserPreview> =>
  client.request("agent_browser_preview", { tab }, envId);

export const agentBrowserClose = (tab: string, envId?: string): Promise<void> => client.request("agent_browser_close", { tab }, envId);

/** Closes every page a session has open in its own browser; resolves with how many went. */
export const agentBrowserCloseSession = (sessionId: string, envId?: string): Promise<number> =>
  client.request("agent_browser_close_session", { sessionId }, envId);

/** Moves the page to the person's own browser, signed in as the agent was, and closes the agent's tab. */
export const agentBrowserShow = (tab: string, envId?: string): Promise<unknown> => client.request("agent_browser_show", { tab }, envId);
