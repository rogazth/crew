/**
 * What the window and the main process agree on about pages. Imported by both
 * sides (esbuild bundles it into main and the preload), so it stays free of
 * DOM and Electron.
 */

import type { SitePermission, SitePermissions } from "./permissions";

/**
 * The one session every page lives in, whatever its workspace: the app signs
 * in once. It is where pages kept their cookies before workspaces had their
 * own, so a sign-in from then is still there.
 */
const PAGE_PARTITION = "persist:crew-browser";
/**
 * No `persist:`: Electron keeps the session in memory, so nothing it stores
 * reaches the disk. Shared by every incognito tab and wiped once the last of
 * them closes.
 */
const INCOGNITO_PARTITION = "crew-incognito";

/** The session a page lives in: the app's own, or the in-memory one an incognito page gets. */
export function partitionFor(incognito = false): string {
  return incognito ? INCOGNITO_PARTITION : PAGE_PARTITION;
}

export function isIncognitoPartition(partition: unknown): partition is string {
  return partition === INCOGNITO_PARTITION;
}

/** Main refuses a webview in any partition this doesn't recognize. */
export function isPagePartition(partition: unknown): partition is string {
  return partition === PAGE_PARTITION || partition === INCOGNITO_PARTITION;
}

/** A webview whose src starts with this asks main to restore a saved back/forward stack instead of loading. */
export const RESTORE_PREFIX = "about:blank#crew-restore=";

/**
 * guest preload → window, via sendToHost, and → main: the person typed into a form on the
 * page. No payload; once per document, so a half-filled form is not discarded.
 */
export const FORM_TYPED = "crew:form-typed";

/** guest preload → main, and it waits for the answer: whether an agent has the page, so what it copies stays off the clipboard and it prints nothing. */
export const AGENT_HAS = "crew:agent-has";

/** guest preload, in a frame → main, and it waits for the answer: whether a press there is an agent's, in a site it has no leave for. */
export const FRAME_PRESSED = "crew:frame-pressed";

/**
 * A page that holds the person with unsaved changes is asked about by the window, over the page, and that takes
 * longer than Chromium waits: the page stays, and on a yes it goes again. main → guest preload: go where you
 * were going. guest preload → window, when it was the window that had sent it.
 */
export const LEAVE = "crew:leave";
export const LEAVE_AGAIN = "crew:leave-again";

/** guest preload → main, and it waits for the answer: the page called `alert`, `confirm` or `prompt`. */
export const PAGE_DIALOG = "crew:page-dialog";
export type DialogKind = "alert" | "confirm" | "prompt";
export type DialogRequest = { type: DialogKind; text: string; value: string };
/** `native`: Chromium shows its own, as the agent that drives the page expects. */
export type DialogAnswer = { native: true } | { ok: boolean; value: string };

export const CHANNELS = {
  /** window → main: agents may use this window's browser, for as long as this page of the window is up. False if main needs to see the person press for it. */
  ready: "browser:ready",
  /** window → main: they may no more. From then on `ready` needs a press. */
  unready: "browser:unready",
  /** window → main: every page an agent could use, and the workspaces it shows (a `ShownPages`). Never a private one, nor a file. */
  pages: "browser:pages",
  /** main → window: all there is between agents and this browser now (an `AgentsSay`). */
  agents: "browser:agents",
  /** window → main: the person takes a tab an agent holds, hands it back or stops the agent (a `HoldAct`). */
  hold: "browser:hold",
  /** window → main: the person pressed Allow on what a crewd asked (a `GivenLeave`). Main believes it only as they press. */
  allow: "browser:allow",
  /** window → main: the person said no to what a crewd asked (a `RefusedLeave`). */
  refuse: "browser:refuse",
  /** window → main: the person wrote to these sessions of a machine, so a no they had may be asked again. */
  wrote: "browser:wrote",
  /** window → main: what the person pressed on a card main raised. */
  answerLeave: "browser:answer-leave",
  /** window → main: the person takes a session's leave back, which stops it wherever it is. */
  revoke: "browser:revoke",
  /** window → main: a session is no more, or its leave came too late: nothing of it is kept. */
  forgetLeave: "browser:forget-leave",
  /** window → main: the person asked for a page of an agent's own browser, which is about to come (an `ExpectedPage`). */
  expect: "browser:expect",
  /** window → main: the commands the window can run right now, so a focused page can forward them. */
  commands: "browser:commands",
  /** window → main: what each physical key types on the layout in use, for chords ⌥ or a dead key leave unnamed. */
  keyboardLayout: "browser:keyboard-layout",
  /** main → window: a chord pressed inside a page belongs to this command. */
  command: "browser:command",
  /** main → window: a page asked for a new tab (target=_blank, window.open, the context menu). */
  openTab: "browser:open-tab",
  /** main → window: a page opened another with nobody pressing anything in it, and it was not let (a `HeldBack`). */
  heldBack: "browser:held-back",
  /** Toggles a page's DevTools in a window of their own. */
  devtools: "browser:devtools",
  snapshot: "browser:snapshot",
  prepareRestore: "browser:prepare-restore",
  /** window → main: whether the launch before this one died before it settled. */
  safeStart: "browser:safe-start",
  /** The window's CSP keeps remote images out, so main fetches a page's icon and hands back a data: URL. */
  favicon: "browser:favicon",
  /** window → main: how tight the machine's memory is, for when hidden pages start to go cold. */
  memoryPressure: "browser:memory-pressure",
  /** main → window: where a download is; a page with one in flight must not be discarded meanwhile. */
  downloads: "browser:downloads",
  /** window → main: cancel, open or show one of this window's downloads. */
  downloadAction: "browser:download-action",
  /** main → window: a page is waiting on the person (a permission, a sign-in, another app). */
  prompt: "browser:prompt",
  /** main → window: a prompt nobody needs any more: its page navigated or closed. */
  promptGone: "browser:prompt-gone",
  /** window → main: what the person answered. */
  answer: "browser:answer",
  /** window → main: every remembered site permission, so main can answer Chromium without asking. */
  sitePermissions: "browser:site-permissions",
  /** main → window: a page stopped answering, or came back. */
  responsive: "browser:responsive",
  /** main → window: the person pressed inside a page. Its presses never reach the window, and what floats over it closes. */
  pressed: "browser:pressed",
  /** window → main: takes away what one site keeps here. */
  clearSite: "browser:clear-site",
  /** window → main: takes away what every site keeps here, or the files kept to load faster (a `ClearRequest`). */
  clearData: "browser:clear-data",
  /** main → window: where an agent is about to act in a page (an `AgentInput`). The focus the page takes with it is not the person's. */
  agentInput: "browser:agent-input",
  /** main → window: what an agent does in a page now, to be shown (an `AgentDoing`). */
  agentDoing: "browser:agent-doing",
  /** Ends a hung page's process so it can load again. */
  kill: "browser:kill",
  print: "browser:print",
  /** window → main: cookies the daemon read from another browser, to write into the pages' session. */
  importCookies: "browser:import-cookies",
  /** window → main: this guest is that tab's page, so an agent's call on the tab finds it. */
  pageGuest: "browser:page-guest",
  /** window → main: every other machine a workspace lives on, by the name its pages reach it at. */
  machines: "browser:machines",
  /** window → main: the machine a guest's workspace lives on, or null for this Mac. */
  guestMachine: "browser:guest-machine",
  /** main → window: an agent needs this tab live; mount it (hidden) and pin it, or add it first. */
  mount: "browser:mount",
  /** main → window: an agent is done with a tab it opened; close it as the person would (a `CloseTabRequest`). */
  closeTab: "browser:close-tab",
  /** window → main: how a `CloseTabRequest` went (a `CloseTabAnswer`). */
  closedTab: "browser:closed-tab",
  /**
   * window → main: open a sign-in (a connector's, a provider server's) in
   * the person's browser, listen for its redirect, and resolve once it ends.
   */
  signIn: "browser:sign-in",
  /** window → main: give up on a sign-in. */
  signInAbort: "browser:sign-in-abort",
} as const;

/**
 * A sign-in the window started (the daemon's `SignIn`, or a provider
 * server's `ProviderSignIn`). Main opens `authUrl` in the person's browser and
 * resolves with the redirect to `redirectUri` whose `state` is this one.
 */
export type SignInRequest = { state: string; authUrl: string; redirectUri: string };

/** Where the vault's sign-ins come back: `REDIRECT_URI` in crates/crew-core/src/connectors/flow.rs. */
export const CREW_REDIRECT_URI = "http://127.0.0.1:17899/callback";

/**
 * How a sign-in ended: the redirect caught, whole; closed before one came; or
 * failed, with why in the person's words.
 */
export type SignInOutcome = { kind: "caught"; url: string } | { kind: "closed" } | { kind: "failed"; message: string };

/** A tab a session uses. `acting`: it has done more than read it, and has it to itself. `control`: the person took it, and the agent waits for it. */
export type BrowserHold = { tab: string; machine: string; holder: string; sessionId: string; acting: boolean; control: boolean };
/** `reload` and `keep` answer a `Reload`. */
export type HoldAct = "take" | "back" | "stop" | "reload" | "keep";

/** Leave a session has, for some sites of a workspace or for any, until half an hour after it last used it. */
export type AgentLeave = { machine: string; sessionId: string; workspaceId: string; sites: string[]; any: boolean };
/**
 * What main asks the person for a session: to use a site, or (`used`) to act on a page they used a moment ago or took back. `near`: the
 * site is on this computer or its network, and the session on another machine. `signsIn`: the page brings the agent's own sign-in.
 */
export type LeaveAsk = {
  id: string;
  machine: string;
  sessionId: string;
  sessionName: string;
  workspaceId: string;
  tab: string | null;
  url: string;
  title: string;
  site: string;
  why: "site" | "used";
  near: boolean;
  signsIn: boolean;
  createdAt: number;
};
export type LeaveAnswer = "allow" | "any" | "deny";
/** A yes for a site lasts this long after it was last used, and this long at most. */
export const LEAVE_MS = 30 * 60_000;
export const LEAVE_MOST_MS = 2 * 60 * 60_000;
/** The same, in the card's words. */
export const LEAVE_LASTS = "30 minutes after its last use, 2 hours at most";
/** What the person said no to, which is not asked again until they write in `chat`, that of whoever started the session. `tab`: only for a page (`used`). */
export type LeaveNo = Pick<LeaveAsk, "machine" | "workspaceId" | "site" | "tab" | "why" | "signsIn"> & { chat: string };
/** Whether a no answers what is asked as well. One to a site is also to going there with a sign-in; one to the sign-in leaves the site to be asked. */
export const answersToo = (no: LeaveNo, asked: LeaveNo): boolean =>
  no.machine === asked.machine && no.chat === asked.chat && no.workspaceId === asked.workspaceId && no.site === asked.site && no.tab === asked.tab && no.why === asked.why && (!no.signsIn || asked.signsIn);
/** The person's no to what a crewd asked. `kin`: the session and whoever started it, the nearest first. */
export type RefusedLeave = { machine: string; workspaceId: string; url: string; signsIn: boolean; kin: string[] };
/** The person's yes to what a crewd asked, with what the card said. Main reads the site off the address itself. */
export type GivenLeave = { machine: string; sessionId: string; workspaceId: string; url: string; tab: string | null; any: boolean; signsIn: boolean };
export type ExpectedPage = { machine: string; url: string };
/**
 * A page a session left a script in. `asks`: something is written in it, so whether it is loaded again is the person's to say. `loads`: it
 * is being loaded again. In both it hears nothing of theirs. `left`: they said not now, and it may still read what they do there.
 */
export type Reload = { tab: string; name: string; state: "asks" | "loads" | "left" };
export type AgentsSay = { holds: BrowserHold[]; asks: LeaveAsk[]; nos: LeaveNo[]; leaves: AgentLeave[]; reloads: Reload[] };
export type ShownPages = { pages: { pageId: string; context: string; url: string; title: string }[]; workspaces: string[] };

/** In the page's own pixels, from its corner. `press`: it clicks there. */
export type AgentInput = { webContentsId: number; at: { x: number; y: number } | null; press: boolean };

/**
 * What a call of an agent's does in a page, for the person who watches. `what` is the name of what it does it to, or of the key: the page's own words.
 * What is written in a field, a script and an address are never in it. With `does` null the call is over.
 */
export type AgentDoing = { webContentsId: number; does: AgentDeed | null; what: string | null };
export type AgentDeed = "read" | "look" | "wait" | "click" | "point" | "type" | "key" | "scroll" | "choose" | "attach" | "script" | "go" | "back" | "forward" | "reload";

/**
 * `open`: a tab an agent just made, to add to its strip in the background; `machine` is the one the agent is on.
 * Otherwise the tab is in one of the window's strips already, and is not loaded.
 */
export type MountRequest = { tab: string; context: string; url: string; title: string; machine: string; open: boolean };

/** `context`: the strip the tab is in, when the daemon said; the window looks in its own strips otherwise. */
export type CloseTabRequest = { id: number; tab: string; context: string | null };

/** "gone": the window holds no such tab. */
export type CloseTabAnswer = { id: number; outcome: "closed" | "gone" };

/** `held`: an agent's page sent it, and it is a program: it is in no folder of the person's until they keep it. */
export type DownloadState = "progressing" | "paused" | "held" | "completed" | "cancelled" | "interrupted";

/**
 * One download as the window shows it. `webContentsId` is the page it belongs
 * to (a popup's download belongs to the page that opened it), null when no
 * page of this window started it.
 */
export type DownloadInfo = {
  id: string;
  webContentsId: number | null;
  filename: string;
  url: string;
  /** Empty while a save dialog is still open. */
  path: string;
  received: number;
  /** 0 when the server didn't say. */
  total: number;
  state: DownloadState;
  startedAt: number;
};

export type DownloadAction = "cancel" | "open" | "reveal" | "resume" | "keep";

/**
 * What a page waits on. `webContentsId` is the page it shows over. Answers:
 * a permission is `{ allow, remember }`, a sign-in `{ username, password }`
 * or null, another app `{ open }`, and a system block `{ settings }`.
 */
export type PagePrompt =
  /** `machine`: whose apps it would reach, by the name its pages have here. */
  | { kind: "permission"; id: string; webContentsId: number; origin: string; permissions: SitePermission[]; machine?: string }
  | { kind: "auth"; id: string; webContentsId: number; origin: string; realm: string; secure: boolean }
  | { kind: "external"; id: string; webContentsId: number; origin: string; app: string; scheme: string }
  | { kind: "system"; id: string; webContentsId: number; permissions: SitePermission[] }
  /** Something the person should know about the page, with nothing to answer: closing it is all. */
  | { kind: "notice"; id: string; webContentsId: number; origin: string; text: string }
  /** It has changes that were not saved, and was told to go. */
  | { kind: "leave"; id: string; webContentsId: number }
  /** `alert`, `confirm` or `prompt`. The page is stopped until it is answered. `again`: it has asked before, and may be told to stop. */
  | { kind: "dialog"; id: string; webContentsId: number; origin: string; type: DialogKind; text: string; value: string; again: boolean };

export type PromptAnswer =
  | { allow: boolean; remember: boolean }
  | { username: string; password: string }
  | { open: boolean }
  | { settings: boolean }
  | { leave: boolean }
  | { ok: boolean; value: string; quiet: boolean }
  | null;

export type ClearRequest = { sites: boolean; cache: boolean };

export type Responsiveness = { webContentsId: number; hung: boolean };

export type { SitePermissions };

export type HeldBack = { openerId: number; url: string };

/** `incognito`: the tab opens in the workspace's in-memory session, as every tab an incognito page opens does. */
export type OpenTabRequest = { url: string; background: boolean; openerId: number; incognito: boolean };
