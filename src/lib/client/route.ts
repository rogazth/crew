/** The window's own daemon. Remote ids are the ones stored beside it. */
export const LOCAL = "local";

export type RouteMaps = {
  /** The workspace's active machine: a workspace can be on several. */
  workspace: Pick<ReadonlyMap<string, string>, "get" | "has">;
  /** Who keeps what every machine shares of a workspace. Left out, its active machine does. */
  shared?: (workspaceId: string) => string;
  /** The machine a workspace's icon is read from, whatever is on screen. Left out, its active machine. */
  icon?: (workspaceId: string) => string;
  /** The machine of a terminal whose id names none. Left out, its workspace's active one. */
  pane?: (workspaceId: string) => string;
  session: ReadonlyMap<string, string>;
  /** Workspace and worktree directories, longest prefix wins. */
  path: ReadonlyMap<string, string>;
  routine: ReadonlyMap<string, string>;
  /** Commands by id: a run's PTY is named after its command alone. */
  process: ReadonlyMap<string, string>;
};

/**
 * Calls that always belong to this Mac: its preferences, its browser, and the
 * address book of remotes. A workspace's sessions, files and terminals follow
 * the daemon that holds that workspace.
 */
const LOCAL_METHODS = new Set([
  "state_get",
  "state_set",
  "state_delete",
  "active_workspace_get",
  "active_workspace_set",
  "workspace_reorder",
  "workspace_home",
  "messages_search",
  "remote_list",
  "remote_upsert",
  "remote_delete",
  "browser_history_visit",
  "browser_history_title",
  "browser_history_suggest",
  "browser_history_list",
  "browser_history_delete",
  "browser_history_clear",
  "browser_cookie_sources",
  "browser_cookies_read",
  "browser_page_save",
  "browser_page_get",
  "browser_page_delete",
  "registry_search",
  "registry_status",
  "registry_match",
  // Crew's connectors and the vault that signs them in: this Mac's, for now.
  "connectors_list",
  "builtin_list",
  "connector_add",
  "connector_remove",
  "connector_connect",
  "vault_callback",
  "sign_in_cancel",
  "account_rename",
  "account_remove",
  "account_refresh",
  "account_workspaces_set",
  "tool_set",
]);

/** Calls about "the machine in front of you": the focused workspace's. */
const FOCUS_METHODS = new Set(["agent_installed", "agent_models", "write_temp_file"]);

/** What a workspace is on every machine: its name, its description and rules, and whether it exists. */
const SHARED_METHODS = new Set(["workspace_rename", "workspace_delete", "workspace_profile_get", "workspace_profile_save"]);
const ICON_METHODS = new Set(["workspace_icon_get", "workspace_icon_set"]);

function text(params: Record<string, unknown>, key: string): string | null {
  const value = params[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The daemon a call belongs to. `explicit` is a machine the caller already
 * chose; `focus` is the focused workspace's, the answer for a path no known
 * workspace holds (a terminal link to /etc/hosts on the machine in front).
 */
export function routeEnv(
  method: string,
  params: Record<string, unknown>,
  maps: RouteMaps,
  explicit?: string,
  focus: string = LOCAL,
): string {
  if (explicit) return explicit;
  // A find inside one chat asks the daemon that holds its transcript; across
  // sessions, the search stays with this Mac's.
  if (method === "messages_search") {
    const ids = params.sessionIds;
    const only = Array.isArray(ids) && ids.length === 1 && typeof ids[0] === "string" ? ids[0] : null;
    if (only && maps.session.has(only)) return maps.session.get(only) ?? LOCAL;
  }
  if (LOCAL_METHODS.has(method)) return LOCAL;
  if (FOCUS_METHODS.has(method)) return focus;

  // A session is on one machine, its workspace maybe on several: the session says.
  const sessionId = text(params, "sessionId");
  if (sessionId && maps.session.has(sessionId)) return maps.session.get(sessionId) ?? LOCAL;

  const id = text(params, "id");
  // So does a command, whose workspace may have others on another machine.
  if (id && method.startsWith("process_") && maps.process.has(id)) return maps.process.get(id) ?? LOCAL;

  const workspaceId = text(params, "workspaceId");
  const named = workspaceId ?? id;
  if (named && maps.workspace.has(named)) {
    if (maps.shared && SHARED_METHODS.has(method)) return maps.shared(named);
    if (maps.icon && ICON_METHODS.has(method)) return maps.icon(named);
  }
  if (workspaceId && maps.workspace.has(workspaceId)) return maps.workspace.get(workspaceId) ?? LOCAL;

  const routineId = text(params, "routineId");
  if (routineId && maps.routine.has(routineId)) return maps.routine.get(routineId) ?? LOCAL;

  if (id && maps.session.has(id)) return maps.session.get(id) ?? LOCAL;
  if (id && maps.workspace.has(id)) return maps.workspace.get(id) ?? LOCAL;
  if (id && maps.routine.has(id)) return maps.routine.get(id) ?? LOCAL;
  const pane = id && method.startsWith("pty_") ? envForPane(id, maps) : null;
  if (pane) return pane;

  if (method === "session_reorder" && Array.isArray(params.ids)) {
    const first = params.ids.find((item) => typeof item === "string");
    if (typeof first === "string" && maps.session.has(first)) return maps.session.get(first) ?? LOCAL;
  }

  const path = text(params, "path") ?? text(params, "cwd");
  if (path) return envForPath(path, maps.path) ?? focus;
  return LOCAL;
}

/**
 * The environment of a terminal's PTY. Its id is the pane's:
 * `<workspace>[@<worktree>]/<tab>[#<machine>]`. A command's run is `process:<process>:<run>`.
 */
export function envForPane(id: string, maps: Pick<RouteMaps, "session" | "workspace" | "process" | "pane">): string | null {
  const direct = maps.session.get(id);
  if (direct) return direct;
  if (id.startsWith("process:")) return maps.process.get(id.split(":")[1] ?? "") ?? null;
  const workspace = id.split("/")[0]?.split("@")[0];
  if (!workspace || !maps.workspace.has(workspace)) return null;
  const named = /#([^#/@]+)$/.exec(id)?.[1];
  return named ?? maps.pane?.(workspace) ?? maps.workspace.get(workspace) ?? null;
}

/** The environment whose directory contains `path`, the longest one when several do. */
export function envForPath(path: string, paths: ReadonlyMap<string, string>): string | null {
  let best: string | null = null;
  let length = -1;
  for (const [root, env] of paths) {
    if (path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`)) {
      if (root.length > length) {
        best = env;
        length = root.length;
      }
    }
  }
  return best;
}
