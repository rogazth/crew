import { app, BrowserWindow, ipcMain, Notification, shell } from "electron";
import {
  BODY_LIMIT,
  NOTIFY_CHANNELS,
  type Banner,
  type BannerResult,
  type BannerState,
  type DockBadge,
  type NotificationTarget,
} from "../src/lib/notify";

/** How long a banner gets to say it showed or failed before it counts as shown. */
const SETTLE_MS = 1500;
/** Banners kept alive for their click; Notification Center holds few more than this anyway. */
const KEEP = 50;

/**
 * Banners on screen. A Notification that is garbage collected takes its click
 * handler with it, so each one is held until it is clicked, closed or replaced.
 */
const live = new Set<Notification>();
/** The banners still in Notification Center about each session, for when the user opens it. */
const bySession = new Map<string, Set<Notification>>();
/** What the last banner said: Settings warns while macOS blocks them. */
let state: BannerState = "unknown";

/** The bundle macOS keys notification permission to: the release's, or Electron's own in dev. */
const BUNDLE_ID = app.isPackaged ? "rogazth.crew" : "com.github.Electron";

/** e2e keeps quiet: no beep, and banners without the OS sound. */
const MUTED = process.env.CREW_E2E === "1";

/** Where the last click leads, until the window asks: one just made is not listening yet. */
let waiting: NotificationTarget | null = null;

/**
 * Brings the window up on the session a banner or the menu bar was about.
 * `window` is the app's one window, if it has one; `reopen` makes it when it was closed.
 */
export function openTarget(
  window: () => BrowserWindow | null,
  reopen: () => void,
  target: NotificationTarget | null,
): void {
  waiting = target;
  const win = window();
  if (!win || win.isDestroyed()) return reopen();
  reveal(win);
  win.webContents.send(NOTIFY_CHANNELS.click);
}

export function registerNotifyIpc(window: () => BrowserWindow | null, reopen: () => void): void {
  ipcMain.handle(NOTIFY_CHANNELS.show, async (_event, banner: Banner) => {
    state = await show(banner, () => openTarget(window, reopen, banner.target ?? null));
    return state;
  });
  ipcMain.handle(NOTIFY_CHANNELS.take, () => {
    const target = waiting;
    waiting = null;
    return target;
  });
  ipcMain.on(NOTIFY_CHANNELS.beep, () => {
    if (!MUTED) shell.beep();
  });
  ipcMain.handle(NOTIFY_CHANNELS.status, () => (Notification.isSupported() ? state : "unsupported"));
  ipcMain.on(NOTIFY_CHANNELS.badge, (_event, badge: DockBadge) => setBadge(badge));
  ipcMain.on(NOTIFY_CHANNELS.dismiss, (_event, sessionId: unknown) => {
    if (typeof sessionId === "string") dismiss(sessionId);
  });
  // In front, nothing is waiting unseen; the window says so too, a beat later.
  app.on("browser-window-focus", () => app.setBadgeCount(0));
  app.once("will-quit", () => app.setBadgeCount(0));
  ipcMain.handle(NOTIFY_CHANNELS.settings, () => {
    if (process.platform !== "darwin") return;
    return shell.openExternal(
      `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${encodeURIComponent(BUNDLE_ID)}`,
    );
  });
}

function setBadge(badge: DockBadge): void {
  const focused = BrowserWindow.getFocusedWindow() !== null;
  const count = Number.isFinite(badge.count) ? Math.max(0, Math.floor(badge.count)) : 0;
  app.setBadgeCount(focused ? 0 : count);
}

function show(banner: Banner, onClick: () => void): Promise<BannerResult> {
  if (!Notification.isSupported()) return Promise.resolve("unsupported");
  const silent = MUTED || banner.silent === true;
  const note = new Notification({
    title: banner.title,
    body: banner.body.slice(0, BODY_LIMIT),
    silent,
    // macOS plays nothing for a banner with no sound named.
    ...(!silent && process.platform === "darwin" ? { sound: "default" } : {}),
  });
  const release = () => forget(note);
  hold(note, banner.target?.sessionId);
  note.on("click", () => {
    release();
    onClick();
  });
  note.on("close", release);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("shown"), SETTLE_MS);
    note.once("show", () => {
      clearTimeout(timer);
      resolve("shown");
    });
    // The only word macOS gives that notifications are off for this app.
    note.once("failed", () => {
      clearTimeout(timer);
      release();
      resolve("blocked");
    });
    note.show();
  });
}

/** Which session each held banner is about. */
const sessionOf = new WeakMap<Notification, string>();

function hold(note: Notification, sessionId: string | undefined): void {
  live.add(note);
  if (sessionId) {
    sessionOf.set(note, sessionId);
    const notes = bySession.get(sessionId) ?? new Set();
    bySession.set(sessionId, notes);
    notes.add(note);
  }
  if (live.size <= KEEP) return;
  const oldest = live.values().next().value;
  if (oldest) forget(oldest);
}

function forget(note: Notification): void {
  live.delete(note);
  note.removeAllListeners();
  const sessionId = sessionOf.get(note);
  const notes = sessionId ? bySession.get(sessionId) : undefined;
  if (!sessionId || !notes) return;
  notes.delete(note);
  if (notes.size === 0) bySession.delete(sessionId);
}

/** The user is looking at the session: its banners come out of Notification Center. */
function dismiss(sessionId: string): void {
  for (const note of bySession.get(sessionId) ?? []) {
    forget(note);
    note.close();
  }
}

/** In front and focused, even from behind another app or the Dock. */
export function reveal(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === "darwin") app.focus({ steal: true });
  win.focus();
}
