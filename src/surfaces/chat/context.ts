import { createContext, useContext } from "react";
import type { Party, ThreadRef } from "../../lib/letters";
import type { PanelEntry } from "../../lib/backgroundPanel";
import type { Process } from "../../lib/processes";
import type { BackgroundCommand } from "../../lib/protocol";
import type { Ask } from "../../lib/turnRuntime";
import type { TreeMention } from "../../lib/agentMentions";
import type { TabMention } from "../../lib/tabMentions";
import type { ProviderId } from "../../lib/providers";
import type { ProjectFile, Session } from "../../lib/types";
import { envOf, envOfSession, focusEnv, machineOfSession } from "../../lib/client/registry";
import type { QueueScope } from "./Queue";
import type { OrchCtx } from "../../lib/orchestrationEvents";
import type { ChoicePick } from "../../lib/blocks";

/** What a chat surface can ask of the shell without a prop for every level. */
export type ChatActions = {
  /** Workspace-relative or absolute; opens a file tab. */
  openPath: (path: string) => void;
  /** Shows a folder (workspace-relative or absolute) in the explorer, opened. */
  openFolder: (path: string) => void;
  /** Where a path a reply names sits on the session's machine: absolute, or null with no folder to read it from. */
  resolvePath: (path: string) => string | null;
  /** Opens a bot's tab: the name on a message from one is a link. */
  openSession: (sessionId: string) => void;
  /**
   * Opens an agent's thread in place, over the chat that holds it: an entry id
   * of the chat's work (`session:<id>`, `command:<id>`) or a session id.
   * `focus` is a letter id the thread opens scrolled to.
   */
  openAgent: (target: string, options?: { focus?: string }) => void;
  /** The workspace index, for `@` mentions. */
  files: ProjectFile[];
  /** The workspace's other bots and sessions, for `#` mentions; absent outside a session's chat. */
  agents?: readonly Session[];
  /** The worktrees of the session's repo, for `#` mentions too; absent outside a session's chat. */
  worktrees?: readonly TreeMention[];
  /** The pages open in the strip on screen, live: what a tab's chip shows and opens. */
  browserTabs?: readonly TabMention[];
  /** The tabs `@` offers, under every name they had while the draft was written; absent where the agent cannot use them. */
  tabs?: readonly TabMention[];
  /** The strip's pages closed this run, newest first: a chip naming one brings it back. */
  closedTabs?: readonly TabMention[];
  /** Brings a page to the front: open, closed this run, or from its saved stack (`saved`, its page). */
  openTab?: (tabId: string, saved?: { url: string; title: string }) => void;
  /** The workspace's commands, whose runs a session started are in its background panel. */
  processes: readonly Process[];
  /** A command's run in a tab of its worktree's strip. */
  openProcessRun: (process: Process, worktree: string | null) => void;
  /** The Connectors page, from this session: what is installed, switching it, and what its project's own servers need. */
  openConnectors: (sessionId: string) => void;
  /** Settings' Usage page: the plan's limits. */
  openUsage: () => void;
  /** Runs the provider's own login in a terminal tab; a clean exit restarts the session's CLI. */
  openLogin: (sessionId: string, provider: string, command: string[]) => void;
  /** Asks the shell's dialog before something that costs the session work: a restart over running background work. */
  confirm: Ask;
  /** The start screen with this provider picked, in that worktree (null is the main checkout). */
  startSession?: (provider: ProviderId, worktree: string | null) => void;
  /** Settings' Providers page on that machine, at this provider's row: its install and sign-in. */
  openProvider?: (provider: ProviderId, envId: string) => void;
};

export const ChatContext = createContext<ChatActions>({
  openPath: () => undefined,
  openFolder: () => undefined,
  resolvePath: () => null,
  openSession: () => undefined,
  openAgent: () => undefined,
  files: [],
  processes: [],
  openProcessRun: () => undefined,
  openConnectors: () => undefined,
  openUsage: () => undefined,
  openLogin: () => undefined,
  confirm: () => undefined,
});

/** The session whose chat is on screen, so a note in it can ask that session to sign in. */
export type ChatSession = {
  id: string;
  provider: string;
  /** Where it runs: a card about the workspace's icon draws the one it has now. */
  workspaceId?: string;
  /** A bot's chat: what it writes is drawn as bubbles, and `---` cuts them. */
  bot?: boolean;
  /** Its `NO_REPLY` is no reply: a bot's, or a session of the user's that a letter woke with nothing to say. A subagent's is its result. */
  quiet?: boolean;
};

export const ChatSessionContext = createContext<ChatSession | null>(null);

export function useChatSession(): ChatSession | null {
  return useContext(ChatSessionContext);
}

/** The machine of what is drawn with no session yet: a start screen's attachments. */
export const ChatEnvContext = createContext<string | undefined>(undefined);

/**
 * The machine this chat's session runs on, which is where the files it names
 * and shows are. With no session yet, the one its screen says, or else the machine on screen.
 */
export function useChatEnv(): string {
  const session = useChatSession();
  const given = useContext(ChatEnvContext);
  if (!session) return given ?? focusEnv();
  return machineOfSession(session.id) ?? (session.workspaceId ? envOf(session.workspaceId) : envOfSession(session.id));
}

export function useChatActions(): ChatActions {
  return useContext(ChatContext);
}

/**
 * Whether an approval can take "don't ask again". A turn Crew drives always can;
 * a CLI's own prompt offers it only when it has a rule to suggest.
 */
export const AlwaysAllow = createContext(true);

/**
 * The chat a checkpoint is drawn in: whose it is (`owner`), the sessions a
 * letter's parties are looked up in, and the way into a pair's thread. No
 * owner, no checkpoints: a chat without one draws letters as it always did.
 */
export type LetterScope = {
  owner: Party | null;
  sessions: readonly Session[];
  openThread: (thread: ThreadRef) => void;
  /** This chat is an agent's thread: who said what is its spine, not beats. */
  inThread?: boolean;
  /** The letter the right panel is open at: its beat says so. */
  openLetter?: string | undefined;
  /** A native subagent's thread has no session of its own to name it. */
  speaker?: { name: string; provider?: string | undefined } | undefined;
  /** Who asked a native subagent: its prompts are that party's words, not the user's. */
  asker?: { id?: string | undefined; name: string; provider?: string | undefined; bot?: boolean | undefined } | undefined;
};

export const LetterContext = createContext<LetterScope>({ owner: null, sessions: [], openThread: () => undefined });

export function useLetterScope(): LetterScope {
  return useContext(LetterContext);
}

/**
 * The chat's work, the one list its status line and sheet read: the cards in
 * the transcript for a subagent or a session started say what the sheet says.
 */
export const WorkContext = createContext<readonly PanelEntry[]>([]);

/** What `eventsOf` (lib/orchestrationEvents) reads about this chat: its sessions, its work list and where a click goes. */
export function useOrchCtx(): OrchCtx {
  const { sessions, owner, openThread } = useLetterScope();
  const entries = useContext(WorkContext);
  const { openAgent } = useChatActions();
  return { sessions, ownerId: owner?.id, ownerName: owner?.name ?? "", entries, openAgent, openThread, owner };
}

/**
 * The choices of a bot's chat: the ones it still offers (`openChoices`), which one the keyboard answers, and how a
 * pick is sent; and the offers already answered (`choicePicks`), drawn with the choice that was picked, whose pick is
 * no message of its own. Without `pick` nothing can be picked any more (a chat read only). Null: none are drawn.
 */
export type ChoiceScope = {
  open: ReadonlySet<string>;
  hot: string | null;
  pick?: (label: string) => Promise<boolean>;
  picks: ReadonlyMap<string, ChoicePick>;
};

export const ChoiceContext = createContext<ChoiceScope | null>(null);

/** The user's queue, for what the transcript's foot offers on each waiting message. Null: it offers nothing. */
export const QueueContext = createContext<QueueScope | null>(null);

/**
 * The background commands a chat's transcript marks, by the tool call that
 * started each, and the way into one's page in the background panel. Empty:
 * no markers, the calls draw as the tool rows they are.
 */
export type BackgroundScope = {
  calls: ReadonlyMap<string, BackgroundCommand>;
  open: (id: string) => void;
};

export const BackgroundContext = createContext<BackgroundScope>({ calls: new Map(), open: () => undefined });

export function useBackgroundScope(): BackgroundScope {
  return useContext(BackgroundContext);
}
