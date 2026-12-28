import type { BranchBase, SessionLastEvent, SessionTurn, WorkspaceRepo } from "./protocol";

export type Workspace = {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  /** Home: the window's own workspace in ~/Crew, not a project the user opened. */
  home?: boolean;
  /** Its own folder on its machine: where a new one's sessions start, and its bots' folders live. */
  root?: string;
  /** The repositories it works with; none from a machine whose Crew is older. */
  repos?: WorkspaceRepo[];
  /** The repository its branches come from, or why it has none; none from a machine whose Crew is older. */
  branchBase?: BranchBase;
};

/**
 * What runs in a session. A bot is a persistent identity whose turns run in
 * its session; a terminal is a session of the user's, a CLI Crew drives turn by turn; a child is a CLI another
 * session started with `start_session`, driven by Crew turn by turn.
 */
export type SessionKind = "bot" | "terminal" | "child";

/** Written by whatever runs the session: the terminal, or the daemon's turns. A child adds starting and exited. */
export type SessionStatus = "starting" | "idle" | "working" | "needs-input" | "done" | "error" | "exited";

/**
 * What it may do without asking: "auto" leaves routine actions to the
 * provider's own reviewer and asks for the risky ones, "full" runs unattended.
 */
export type Autonomy = "auto" | "full";

export type Session = {
  id: string;
  workspaceId: string;
  kind: SessionKind;
  name: string;
  provider: string;
  model: string;
  /** How hard its model thinks; empty is the CLI's own setting. */
  effort: string;
  /** Codex's service tier; empty is the CLI's own. A `-fast` model variant is part of the model id. */
  serviceTier?: string;
  providerSessionId: string | null;
  /** The git worktree it runs in; null is the workspace folder itself. */
  worktree: string | null;
  description: string;
  notifications: boolean;
  autonomy: Autonomy;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  /** The bot whose turns it runs; absent for a terminal and a child. */
  botId?: string;
  /** Whoever started it with `start_session`; absent when the user did. */
  parentId?: string;
  /** How far its transcript had got at its last event. */
  cursor?: number;
  /** The session that launched it with `start_session`; grants nothing. */
  launchedBy?: string;
  /** `launchedBy`'s name now. */
  launchedByName?: string;
  /** `parentId`'s name now. */
  parentName?: string;
  /** How far the user has read it, in `cursor` positions: `cursor > userSeen` is unread. */
  userSeen?: number;
  /** Its last event (a child's): with `status`, what its chip says. */
  lastEvent?: SessionLastEvent;
  /** The turn it is in, and the step it is at (a child's). Null or absent while none goes. */
  turn?: SessionTurn | null;
  /** All it has read and written (a child's), in tokens; absent before its first turn ends and from an older daemon. */
  tokens?: number;
  /** Letters no longer wake it (20 automatic turns in a row); the user's next message resumes it. */
  paused?: boolean;
  /** When it carries on by itself: its plan's limit cut its turn. Null while none does. */
  limitUntil?: number | null;
  /** When it asked to be woken. */
  wakesAt?: number | null;
  /** Changes it asked for that wait on the user's confirmation in its chat. */
  pendingConfirms?: number;
  /** It waits for leave to use the person's browser. The window's own word: no machine says it. */
  asksBrowser?: boolean;
  /** The folder it works in, when its workspace starts sessions in another one now. */
  folder?: string;
  /** The last thing said in its chat, in one line; absent before the first and from an older daemon. */
  lastMessage?: { text: string; at: number; from: "user" | "agent" };
};

/** A git worktree of a workspace's repo. The main checkout comes first; outside git there is only it, branchless. */
export type Worktree = {
  path: string;
  branch: string | null;
  main: boolean;
  /** Lines added and removed against where the branch left the main checkout, uncommitted work included. */
  add: number;
  del: number;
  /** Entries `git status` lists. */
  dirty: number;
  /** Why a tool locked it, empty without a reason; null when it is not locked. */
  locked: string | null;
  /** The workspace's name, on its own folder: what it is called there, and not by the folder's name on disk. */
  workspace?: string;
};

export type ProjectFile = {
  name: string;
  path: string;
  relative: string;
};

/** Surfaces that have chrome but no runtime yet. One tab kind covers them all. */
export const STUB_KINDS = ["terminal", "history"] as const;

export type StubKind = (typeof STUB_KINDS)[number];

/** A login a terminal tab runs: for a session, or for a provider server on a machine. */
export type SignInRun =
  | { sessionId: string; command: string[]; server?: string }
  | { envId: string; provider: string; server: string; command: string[] };

/** A pinned tab keeps to the strip's left end, its face alone. */
export type Tab = (
  | { id: string; kind: "session"; sessionId: string }
  | { id: string; kind: "file"; path: string; relative: string }
  /**
   * `url` and `title` are what a cold tab restores and labels itself with; the live page lives in `pages`.
   * An incognito page keeps nothing: no history, no saved stack, and its tab is never written to disk.
   */
  | {
      id: string;
      kind: "browser";
      url: string;
      title: string;
      /** Where the page's favicon lives, so a cold tab can show it before its page comes back. */
      icon?: string;
      incognito?: true;
      /**
       * A file the page renders, in the previews' session. Its URL is made
       * afresh each run, so the tab keeps the file and never a `url`.
       */
      file?: { path: string; relative: string };
    }
  /**
   * A terminal keeps the worktree it was opened in; null or absent is the main checkout.
   * `signIn` runs a login in place of the shell. With `server`, the session
   * reconnects that MCP server when it ends; without one, a clean exit
   * restarts the session's CLI. A provider server's login (`envId`), which
   * no session asked for, has that machine read its servers again.
   */
  | {
      id: string;
      kind: "stub";
      stub: StubKind;
      title: string;
      worktree?: string | null;
      signIn?: SignInRun;
      /** A shell to put a machine right with: it opens there even while the workspace can't be made ready. */
      anywhere?: true;
      /** Typed into the shell once it is up, then Enter: a command someone asked Crew to start for them. Never written to disk. */
      input?: string;
    }
  /** One run of a workspace command: its output, in the worktree it runs in (null, the main checkout). */
  | { id: string; kind: "process"; processId: string; title: string; worktree: string | null }
  /**
   * What ⌘T opens: a seat in the strip that becomes whatever is picked in it,
   * started in the worktree it was opened in (null, the main checkout). Never
   * written to disk, and never in the reopen stack.
   */
  | { id: string; kind: "blank"; worktree: string | null }
) & {
  pinned?: true;
  /** The machine it is on, in a workspace on several; left out, the workspace's usual one. A session's tab is on its session's. */
  machine?: string;
};
