import type { Session, Workspace, Worktree } from "./types";

/**
 * Where a session runs: its worktree while git lists it, else the main
 * checkout. `worktrees` is git's list, null until git answers, when the
 * session's worktree is taken at its word. The session keeps its worktree:
 * made again, the worktree is the session's again.
 */
export function sessionPath(session: Session, workspace: Workspace, worktrees: Worktree[] | null): string {
  return placePath(session.worktree, workspace, worktrees);
}

/** The same rule for anything kept in a worktree, a tab strip too; null is the main checkout. */
export function placePath(worktree: string | null, workspace: Workspace, worktrees: Worktree[] | null): string {
  if (!worktree || (worktrees && !worktrees.some((entry) => entry.path === worktree))) return workspace.path;
  return worktree;
}

/**
 * The folder a session's files are named from, `place` being where the window
 * has it: the one it began in, when its workspace starts sessions in another
 * now. One in a worktree, or on none that git lists, is where `place` says.
 */
export function sessionFolder(session: Session | null, place: string, workspace: Workspace | null): string {
  return session?.folder && place === workspace?.path ? session.folder : place;
}

/** A path in a folder the workspace links to, by its link in the workspace's own folder, where the explorer shows it. */
export function throughLink(path: string, workspace: Workspace): string {
  // One still opened on a folder of the user's shows that folder as it is.
  if (!workspace.root || workspace.path !== workspace.root || path === workspace.root || path.startsWith(`${workspace.root}/`)) return path;
  const repo = workspace.repos?.find(({ path: at, state }) => state === "ready" && (path === at || path.startsWith(`${at}/`)));
  return repo ? `${workspace.root}/${repo.name}${path.slice(repo.path.length)}` : path;
}

/**
 * Worktrees this workspace's sessions run in that git's list does not have
 * yet, as one key: made by `start_session` (worktree new), the session arrives
 * before the window asks git again. Empty when there are none.
 */
export function unlistedWorktrees(sessions: Session[], workspace: Workspace, worktrees: Worktree[]): string {
  const listed = new Set(worktrees.map((tree) => tree.path));
  const missing = new Set(
    sessions.flatMap((session) =>
      session.workspaceId === workspace.id && session.worktree && !listed.has(session.worktree) ? [session.worktree] : [],
    ),
  );
  return [...missing].sort().join("\n");
}

/**
 * The repository a workspace's branches come from, or why it has none, as
 * crewd says (`workspace::branch_base`). A machine whose Crew is older says
 * nothing: there, as before, the workspace's own folder.
 */
export type BranchBase = { path: string; blocked: null } | { path: null; blocked: string };

export function branchBase(workspace: Workspace | null): BranchBase {
  if (!workspace) return { path: "", blocked: null };
  const said = workspace.branchBase;
  if (!said) return { path: workspace.path, blocked: null };
  if (said.path !== null) return { path: said.path, blocked: null };
  return { path: null, blocked: said.blocked ?? "There’s no repository to start a branch from." };
}

/**
 * A workspace's worktrees as git lists them, the main checkout answering to the
 * workspace's own path: git may spell it resolved (/private/…), and sessions
 * with no worktree run in the workspace folder.
 */
export function asListed(list: Worktree[], { path, name }: Pick<Workspace, "path" | "name">): Worktree[] {
  return list.map((tree) => (tree.main ? { ...tree, path, workspace: name } : tree));
}

/** What a worktree is called: its branch; with none, the workspace's name on its own folder, and the folder's anywhere else (a detached HEAD, as agents leave theirs). */
export function worktreeLabel(tree: Worktree): string {
  if (tree.branch) return tree.branch;
  if (tree.workspace) return tree.workspace;
  return tree.path.split("/").filter(Boolean).at(-1) ?? "Detached";
}


/** The worktree a session runs in, from the list git gave; the main checkout when its own is gone. */
export function worktreeOf(session: Session, workspace: Workspace, worktrees: Worktree[]): Worktree | undefined {
  const path = sessionPath(session, workspace, worktrees);
  return worktrees.find((tree) => tree.path === path) ?? worktrees.find((tree) => tree.main);
}

/** Git refuses branch names with spaces and a few symbols; this catches the common ones before it does. */
export function branchError(branch: string): string | null {
  const name = branch.trim();
  if (!name) return "Branch is required";
  if (/[\s~^:?*[\\]|\.\.|@\{|\/$|^\/|\.lock$/.test(name)) return "Not a valid branch name";
  return null;
}

/**
 * Words typed in a worktree search as a branch git takes: lower case, each run
 * of anything else a dash, slashes kept as folders. "Lorem ipsum" is
 * `lorem-ipsum`, "feat/New login" `feat/new-login`; null when nothing is left.
 */
export function branchSlug(text: string): string | null {
  const name = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split("/")
    .map((part) =>
      part
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/\.{2,}/g, ".")
        .replace(/-{2,}/g, "-")
        .replace(/^[-.]+|[-.]+$/g, "")
        .replace(/\.lock$/, ""),
    )
    .filter(Boolean)
    .join("/");
  return name && !branchError(name) ? name : null;
}

/** What removing a worktree takes with it, for the prompt that asks. Git keeps the branch. */
export function removalCost(dirty: number, sessions: number, locked: string | null = null): string {
  return [
    locked === null ? "" : `A tool locked it${locked ? ` (${locked})` : ""}; the lock is broken.`,
    dirty > 0
      ? `${dirty} uncommitted ${dirty === 1 ? "change is" : "changes are"} lost with the folder.`
      : "The folder is deleted; the branch stays.",
    sessions > 0 ? `${sessions} ${sessions === 1 ? "session ends" : "sessions end"} with it.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The commands running in a worktree stop before it goes. */
export function commandsCost(names: string[]): string {
  if (names.length === 0) return "";
  const listed = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${listed} ${names.length === 1 ? "stops" : "stop"} first.`;
}

/** crewd refusing an unforced removal over work or a lock git sees and the listing did not. */
export function isDirtyRefusal(error: unknown): boolean {
  return error instanceof Error && /( has uncommitted changes| is locked(: .*)?)$/s.test(error.message);
}
