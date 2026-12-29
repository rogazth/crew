/// <reference types="vite/client" />
import type {
  AgentDoing,
  AgentInput,
  AgentsSay,
  ExpectedPage,
  GivenLeave,
  RefusedLeave,
  LeaveAnswer,
  ShownPages,
  ClearRequest,
  CloseTabAnswer,
  CloseTabRequest,
  DownloadAction,
  DownloadInfo,
  HeldBack,
  HoldAct,
  MountRequest,
  OpenTabRequest,
  SignInOutcome,
  SignInRequest,
  PagePrompt,
  PromptAnswer,
  Responsiveness,
  SitePermissions,
} from "./browser/bridge";
import type { ImageMenuOutcome, ImageMenuRequest } from "./browser/files";
import type { MachineRoute } from "./browser/machines";
import type { CarryAsk, CarryProgress, Ready } from "./carry";
import type { MemoryPressure } from "./browser/retention";
import type { NavSnapshot } from "./browser/snapshot";
import type { LinksHost } from "./linkHost";
import type { LoginItemState } from "./loginItem";
import type { KeyboardLayout, LiveCommand } from "./keymap";
import type { Banner, BannerResult, BannerState, DockBadge, NotificationTarget } from "./notify";
import type { ImportedCookie, RemoteEnv } from "./protocol";
import type { InstallInput, InstallStep, ManualRemote, RemoteUpdateResult, RemoteUpdateState, SshHost, Tailnet } from "./remotes";
import type { AppInfo } from "./appInfo";
import type { ReleaseList, UpdateState } from "./update";
import type { TraceHost } from "./trace";
import { matches, TOUCH } from "./media";
import { ON_PHONE, phoneDaemonInfo, phoneLinks, phoneMachines } from "./phoneHost";

export type OpenOptions = { multiple?: boolean; directory?: boolean };

export type DaemonInfo = { url: string; token: string };

type CrewHost = {
  daemonInfo(): Promise<DaemonInfo>;
  appInfo(): Promise<AppInfo>;
  /** Opens the third-party licenses file; resolves why it could not, or "". */
  openLicenses(): Promise<string>;
  open(opts: OpenOptions): Promise<string | string[] | null>;
  homeDir(): Promise<string>;
  openUrl(url: string): Promise<void>;
  notify(banner: Banner): Promise<BannerResult>;
  onNotificationClick(cb: (target: NotificationTarget | null) => void): () => void;
  notifications: NotificationsHost;
  pathForFile(file: File): string;
  /** Steps the whole window's zoom; 0 puts it back to actual size. */
  zoom(delta: number): Promise<void>;
  /** Puts a Mac's close, minimize and zoom buttons on the header line of the layout shown. */
  windowButtons?(layout: "flat" | "inset"): void;
  /** Something is under way that closing the app would leave half done: until it is not, the app asks before it closes. */
  holdOpen?(on: boolean): void;
  colorMode: ColorModeHost;
  loginItem?: LoginItemHost;
  /** Outside Electron the host of the page asks (`phoneLinks`), if it has one. */
  links?: LinksHost;
  /** The window's events for the trace main keeps. Absent outside Electron. */
  trace?: TraceHost;
  update: UpdateHost;
  browser: BrowserHost;
  files: FilesHost;
  carry?: CarryHost;
  remotes?: RemotesHost;
};

/** The rest of what a notification needs from main. */
export type NotificationsHost = {
  /** The OS's own alert sound. */
  beep(): void;
  /** A custom sound's bytes; null for a file that is not audio, too big, or gone. */
  status(): Promise<BannerState>;
  /** Crew's page in System Settings › Notifications. */
  openSettings(): Promise<void>;
  setBadge(badge: DockBadge): void;
  /** Takes the banner about something out of Notification Center: the user has seen it. */
  dismiss(about: string): void;
  /** Whether the window is the one the person is in. The page alone can't tell: with the focus in a page of the browser it has none. Absent from a main started before this. */
  isFront?(): Promise<boolean>;
  onFront?(cb: (is: boolean) => void): () => void;
};

/** Files shown as pages, and handed to Finder. Absent outside Electron. */
export type FilesHost = {
  /** Null for a path main will not serve. `envId` is the machine the file is on, this computer when absent. */
  url(root: string, path: string, envId?: string): Promise<string | null>;
  reveal(path: string): Promise<void>;
  /** Resolves to why it could not open, or "" once it did. */
  openExternal(path: string): Promise<string>;
  /** macOS's menu for an image in the viewer: Copy Image, Save Image As…. */
  imageMenu?(request: ImageMenuRequest): Promise<ImageMenuOutcome>;
};

/** Files carried out of the window, to any other app. A main started before this has none. */
export type CarryHost = {
  /** Has them ready to be handed to the system, copied to this computer where they are not on it. */
  ready(ask: CarryAsk): Promise<Ready>;
  /** Hands over those of that ask: the system carries them from there. False when it does not, as with the button of the mouse up already. */
  start(id: string): Promise<boolean>;
  /** They are not wanted any more. */
  stop(id: string): void;
  /** Copies them to Downloads, however large. */
  save(ask: CarryAsk): Promise<Ready>;
  onProgress(cb: (progress: CarryProgress) => void): () => void;
};

/** Machines other than this Mac. Absent outside Electron. */
export type RemotesHost = {
  tailnet(): Promise<Tailnet>;
  /** The Hosts in ~/.ssh/config. */
  sshHosts(): Promise<SshHost[]>;
  install(input: InstallInput): Promise<RemoteEnv>;
  /** Stops the install running now: its ssh runs end and the half-uploaded file is removed. */
  cancelInstall(): Promise<void>;
  onProgress(cb: (step: InstallStep) => void): () => void;
  /** `warning`: crewd was updated and runs, but lingering is off, so it may stop at logout. */
  update(id: string): Promise<{ warning: string | null }>;
  /** Its sessions mid-turn or waiting on an answer, which an update or a restart now would cut off. */
  busySessions(id: string): Promise<number>;
  /** Updates the machine as soon as no session works there. */
  queueUpdate(id: string): Promise<void>;
  /** Drops a waiting update; an automatic one leaves that version alone for a few hours. */
  cancelUpdate(id: string): Promise<void>;
  /** The machines main's updater is waiting on or updating. */
  updateStates(): Promise<Record<string, RemoteUpdateState>>;
  onUpdateStates(cb: (states: Record<string, RemoteUpdateState>) => void): () => void;
  /** An update main started on its own (or queued by the user) ended. */
  onAutoUpdated(cb: (result: RemoteUpdateResult) => void): () => void;
  /** `id` is a remote's, or `"local"` for this Mac's crewd (its window reloads once it is back). */
  restart(id: string): Promise<void>;
  /**
   * Over ssh, starts a remote's crewd if systemd has it stopped; true when it
   * did. At most once a minute per machine, and never during an update, restart or removal.
   */
  revive(id: string): Promise<boolean>;
  /**
   * `wipe` deletes `~/.crew` on the machine. Leaving it is the ordinary answer.
   * The machine leaves Crew even when SSH fails; `warning` says what was left running.
   */
  remove(id: string, wipe: boolean): Promise<{ warning: string | null }>;
  /** The tail of the daemon's log: a remote's, or `"local"` for this Mac's `crewd.log`. */
  logs(id: string): Promise<string>;
  token(id: string): Promise<string | null>;
  /** The ws:// URL that reaches its crewd from here: its tailnet address, or this Mac's end of an ssh tunnel. */
  endpoint(id: string): Promise<string>;
  /** A daemon that is already running, for tests and a second local `crewd serve`. */
  add(input: ManualRemote): Promise<RemoteEnv>;
  onWake(cb: () => void): () => void;
};

/** Light, dark or system, applied by main to the window and every page. Absent outside Electron. */
export type ColorModeHost = {
  get(): Promise<string>;
  set(mode: string): Promise<void>;
};

/** Whether Crew opens at login. Absent outside Electron. */
export type LoginItemHost = {
  get(): Promise<LoginItemState>;
  set(enabled: boolean): Promise<LoginItemState>;
};

/** The updater's main-process half. Absent outside Electron. */
export type UpdateHost = {
  current(): Promise<UpdateState>;
  onState(cb: (state: UpdateState) => void): () => void;
  /** Looks for a newer release now. */
  check(): Promise<void>;
  /** Downloads and stages the offered release. */
  download(): Promise<void>;
  /** Applies the staged release and relaunches. */
  restart(): Promise<void>;
  dismiss(): Promise<void>;
  cancel(): Promise<void>;
  /** The menu asked for a check: show About. */
  onShow(cb: () => void): () => void;
  releases(): Promise<ReleaseList>;
};

/** The browser's main-process half. Absent outside Electron (the mock, the screenshot build). */
export type BrowserHost = {
  /** Agents may use this window's browser: only from then on, and until this page of the window goes, main offers it to every machine. Whether it does: once turned off, only as the person presses. */
  ready(): Promise<boolean>;
  /** They may no more: main stops them all, and leaves nothing of theirs in a page. */
  unready(): void;
  /** Every page an agent could use, and the workspaces there are, each time one changes. */
  setPages?(shown: ShownPages): void;
  /** What agents do in the browser, have leave for and ask for, whole, each time it changes. */
  onAgents?(cb: (say: AgentsSay) => void): () => void;
  /** The person said yes to what a crewd asked. Whether main saw them press. */
  allow?(given: GivenLeave): Promise<boolean>;
  /** They said no to it: it is not asked again until they write in that chat. */
  refuse?(no: RefusedLeave): Promise<void>;
  /** They wrote to these sessions of a machine. */
  wrote?(machine: string, sessions: string[]): void;
  /** What they said to what main asked. */
  answerLeave?(id: string, answer: LeaveAnswer | "unknown"): Promise<boolean>;
  /** They take a session's leave back: it stops everywhere. */
  revoke?(machine: string, sessionId: string): Promise<void>;
  forgetLeave?(machine: string, sessionId: string): Promise<void>;
  /** A page they asked for, from an agent's own browser, is about to come. */
  expect?(page: ExpectedPage): Promise<boolean>;
  /** The person's word on a tab an agent holds. Whether there was one to hear it. */
  hold?(tab: string, act: HoldAct): Promise<boolean>;
  onCloseTab?(cb: (request: CloseTabRequest) => void): () => void;
  answerCloseTab?(answer: CloseTabAnswer): void;
  setCommands(list: LiveCommand[]): void;
  setKeyboardLayout(layout: KeyboardLayout): void;
  onCommand(cb: (id: string) => void): () => void;
  onOpenTab(cb: (request: OpenTabRequest) => void): () => void;
  /** Every change to one of this window's downloads, whole. */
  onDownload(cb: (download: DownloadInfo) => void): () => void;
  /** Resolves why it could not be done ("the file is gone"), or "". */
  downloadAction(id: string, action: DownloadAction): Promise<string>;
  onPrompt(cb: (prompt: PagePrompt) => void): () => void;
  /** A page opened another by itself, and it was held back. */
  onHeldBack?(cb: (held: HeldBack) => void): () => void;
  /** A prompt main took back: its page navigated or closed. */
  onPromptGone(cb: (id: string) => void): () => void;
  answer(id: string, value: PromptAnswer): void;
  /** The remembered decisions, whole, each time they change. */
  setSitePermissions(decisions: SitePermissions): void;
  /** Every host whose bad certificate the person got past, whole, each time it changes. Until then main lets no one through. */
  setCertificateExceptions?(hosts: string[]): void;
  onResponsive(cb: (state: Responsiveness) => void): () => void;
  /** The person pressed inside a page: the window's own document never hears of it. */
  onPressed?(cb: (webContentsId: number) => void): () => void;
  /** Takes away what one site keeps, in the session `incognito` pages have or in everyone else's. */
  clearSite?(origin: string, incognito: boolean): Promise<void>;
  clearData?(request: ClearRequest): Promise<void>;
  /** An agent is about to act in this page, there: whatever focus the page takes goes back. */
  onAgentInput(cb: (input: AgentInput) => void): () => void;
  onAgentDoing?(cb: (doing: AgentDoing) => void): () => void;
  /** Ends a hung page's process. */
  kill(webContentsId: number): Promise<void>;
  print(webContentsId: number): Promise<void>;
  /** Resolves whether DevTools are open afterwards. */
  toggleDevTools(webContentsId: number): Promise<boolean>;
  snapshot(webContentsId: number): Promise<NavSnapshot | null>;
  /** `machine`: the alias of the machine the page's workspace lives on, null for this Mac. */
  prepareRestore(token: string, entriesJson: string, index: number, machine: string | null): Promise<boolean>;
  /** Through the pages' session, so an icon behind a sign-in loads; an incognito page's through its in-memory one. */
  /** `page`: the address of the page whose icon it is. */
  favicon(url: string, incognito?: boolean, page?: string): Promise<string | null>;
  /** How tight the machine's memory is, read from the OS. */
  memoryPressure(): Promise<MemoryPressure>;
  safeStart(): Promise<boolean>;
  /** Into every page's session; incognito pages never see them. */
  importCookies(cookies: ImportedCookie[]): Promise<{ imported: number; failed: number }>;
  /** Every other machine a workspace lives on, so `<alias>.localhost` reaches its loopback. */
  setMachines?(machines: MachineRoute[]): Promise<void>;
  /** Tells main which tab a guest shows, so an agent's call on the tab reaches it. */
  reportGuest(tab: string, webContentsId: number): void;
  /** Tells main which machine a guest's workspace lives on, so its `localhost` goes there. */
  reportMachine?(webContentsId: number, machine: string | null): void;
  /** An agent needs a tab live that is cold, or not in this window yet. */
  onMount(cb: (request: MountRequest) => void): () => void;
  /**
   * Opens a sign-in in the person's browser and
   * resolves once it ends: with the redirect it caught, or closed before one came.
   */
  signIn?(request: SignInRequest): Promise<SignInOutcome>;
  /** Ends a sign-in; its `signIn` resolves closed. */
  abortSignIn?(state: string): Promise<void>;
};

declare global {
  interface Window {
    crewHost?: CrewHost;
  }
}

/** The app around the window, when there is one: not the mock in a browser. */
export function crewHost(): CrewHost | undefined {
  return typeof window !== "undefined" ? window.crewHost : undefined;
}

export function browserHost(): BrowserHost | null {
  return crewHost()?.browser ?? null;
}

export function filesHost(): FilesHost | null {
  return crewHost()?.files ?? null;
}

export function carryHost(): CarryHost | null {
  return crewHost()?.carry ?? null;
}

export function remotesHost(): RemotesHost | null {
  return crewHost()?.remotes ?? null;
}

/** What the registry dials other machines with. `list`: which there are, for a page whose crewd does not keep them. */
export type MachinesHost = Pick<RemotesHost, "token" | "endpoint"> & Partial<Pick<RemotesHost, "revive">> & { list?(): Promise<RemoteEnv[]> };

export function machinesHost(): MachinesHost | null {
  return remotesHost() ?? (ON_PHONE ? phoneMachines : null);
}

export function colorModeHost(): ColorModeHost | null {
  return crewHost()?.colorMode ?? null;
}

export function linksHost(): LinksHost | null {
  return crewHost()?.links ?? (ON_PHONE ? phoneLinks : null);
}

export function loginItemHost(): LoginItemHost | null {
  return crewHost()?.loginItem ?? null;
}

export function updateHost(): UpdateHost | null {
  return crewHost()?.update ?? null;
}

/** The running build, for About. Null outside Electron. */
export async function appInfo(): Promise<AppInfo | null> {
  return (await crewHost()?.appInfo()) ?? null;
}

/** Resolves why the licenses file did not open, or "". */
export async function openLicenses(): Promise<string> {
  const host = crewHost();
  return host ? host.openLicenses() : "Licenses are in the installed app.";
}

export async function daemonInfo(): Promise<DaemonInfo> {
  const host = crewHost();
  if (host) return host.daemonInfo();
  if (import.meta.env.DEV) return devDaemonInfo();
  if (ON_PHONE) return phoneDaemonInfo();
  throw new Error("The background service is not available");
}

/**
 * In a plain browser, `npm run web:design`'s dev server runs the checkout's
 * crewd and hands out its token (dev/daemon.ts). The socket goes through the
 * page's own host, so it works on loopback and through a proxy to it alike.
 */
async function devDaemonInfo(): Promise<DaemonInfo> {
  const response = await fetch("/__crew/daemon");
  if (!response.ok) throw new Error("The background service is not available: run npm run web:design");
  const { token } = (await response.json()) as { token: string };
  const url = new URL("/__crew/ws", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return { url: url.toString(), token };
}

export async function open(opts: OpenOptions): Promise<string | string[] | null> {
  const host = crewHost();
  if (host) return host.open(opts);
  return browserOpen(opts);
}

export async function zoomApp(delta: number): Promise<void> {
  await crewHost()?.zoom(delta);
}

export async function homeDir(): Promise<string> {
  const host = crewHost();
  if (host) return host.homeDir();
  return "";
}

function allowedUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:" || protocol === "mailto:";
  } catch {
    return false;
  }
}

export async function openUrl(url: string): Promise<void> {
  if (!allowedUrl(url)) return;
  const host = crewHost();
  if (host) return host.openUrl(url);
  window.open(url, "_blank", "noopener,noreferrer");
}

let allowed: Promise<boolean> | null = null;
const clicks = new Set<(target: NotificationTarget | null) => void>();
/** A browser's banners, by what they are about, so seeing it can close them. */
const shown = new Map<string, Notification>();

/** A phone's browser has the word and no page may make one. A computer's may, wherever the page is from. */
const hasBanners = () => typeof Notification !== "undefined" && !matches(TOUCH);

export async function notify(banner: Banner): Promise<BannerResult> {
  const host = crewHost();
  if (host) return host.notify(banner);
  if (!hasBanners()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") {
    if (!allowed) {
      allowed = Notification.requestPermission()
        .then((state) => state === "granted")
        .catch(() => false);
    }
    if (!(await allowed)) return "blocked";
  }
  const note = new Notification(banner.title, { body: banner.body, silent: banner.silent ?? false });
  note.onclick = () => {
    window.focus();
    for (const cb of clicks) cb(banner.target ?? null);
  };
  const { about } = banner;
  if (about) {
    shown.get(about)?.close();
    shown.set(about, note);
    note.onclose = () => {
      if (shown.get(about) === note) shown.delete(about);
    };
  }
  return "shown";
}

/** The user has seen what it is about: its banner no longer waits for them. */
export function dismissNotifications(about: string): void {
  const host = crewHost();
  if (host) return host.notifications.dismiss(about);
  shown.get(about)?.close();
}

export function beep(): void {
  crewHost()?.notifications.beep();
}

/** Whether banners get through. A browser answers from its own permission. */
export async function notificationStatus(): Promise<BannerState> {
  const host = crewHost();
  if (host) return host.notifications.status();
  if (!hasBanners()) return "unsupported";
  return Notification.permission === "denied" ? "blocked" : Notification.permission === "granted" ? "shown" : "unknown";
}

export function notificationsHost(): NotificationsHost | null {
  return crewHost()?.notifications ?? null;
}

/** A banner was clicked: the window is already in front, `target` is where to go. */
export function onNotificationClick(cb: (target: NotificationTarget | null) => void): () => void {
  const host = crewHost();
  if (host) return host.onNotificationClick(cb);
  clicks.add(cb);
  return () => {
    clicks.delete(cb);
  };
}

export function pathForFile(file: File): string {
  const host = crewHost();
  if (host) return host.pathForFile(file);
  const path = "path" in file && typeof file.path === "string" ? file.path : "";
  return path;
}

function browserOpen(opts: OpenOptions): Promise<string | string[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = !!opts.multiple;
    if (opts.directory) input.setAttribute("webkitdirectory", "");
    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) {
        resolve(null);
        return;
      }
      if (opts.directory) {
        const dir = directoryOf(files[0]!);
        resolve(opts.multiple ? files.map(browserPath) : dir);
        return;
      }
      const paths = files.map(browserPath);
      resolve(opts.multiple ? paths : (paths[0] ?? null));
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

function browserPath(file: File): string {
  return pathForFile(file) || file.webkitRelativePath || file.name;
}

function directoryOf(file: File): string {
  const path = pathForFile(file);
  const relative = file.webkitRelativePath;
  if (path && relative && path.endsWith(relative)) {
    return path.slice(0, -relative.length).replace(/\/$/, "") || path;
  }
  if (path) {
    const slash = path.lastIndexOf("/");
    return slash > 0 ? path.slice(0, slash) : path;
  }
  const slash = relative.indexOf("/");
  return slash === -1 ? file.name : relative.slice(0, slash);
}
