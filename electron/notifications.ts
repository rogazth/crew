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
/** The banner still in Notification Center about each thing, for when the user sees it. */
const byAbout = new Map<string, Notification>();
/** What the last banner said: Settings warns while macOS blocks them. */
let state: BannerState = "unknown";

/** The bundle macOS keys notification permission to: the release's, or Electron's own in dev. */
const BUNDLE_ID = app.isPackaged ? "rogazth.crew" : "com.github.Electron";

/** e2e keeps quiet: no beep, and banners without the OS sound. Its window is hidden, and counts as the one the person is in until it is blurred. */
const MUTED = process.env.CREW_E2E === "1";

/** Where the last click leads, until the window asks: one just made is not listening yet. */
let waiting: NotificationTarget | null = null;

/**
 * Brings the window up on what a banner or the menu bar was about.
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
  ipcMain.on(NOTIFY_CHANNELS.dismiss, (_event, about: unknown) => {
    if (typeof about === "string") dismiss(about);
  });
  ipcMain.handle(NOTIFY_CHANNELS.isFront, () => MUTED || (window()?.isFocused() ?? false));
  const say = (is: boolean) => (_event: unknown, win: BrowserWindow) => {
    if (win === window() && !win.isDestroyed()) win.webContents.send(NOTIFY_CHANNELS.front, is);
  };
  app.on("browser-window-focus", say(true));
  app.on("browser-window-blur", say(false));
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
  if (banner.about) dismiss(banner.about);
  hold(note, banner.about);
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

function hold(note: Notification, about: string | undefined): void {
  live.add(note);
  if (about) byAbout.set(about, note);
  if (live.size <= KEEP) return;
  const oldest = live.values().next().value;
  if (oldest) forget(oldest);
}

function forget(note: Notification): void {
  live.delete(note);
  note.removeAllListeners();
  for (const [about, held] of byAbout) if (held === note) byAbout.delete(about);
}

/** The user is looking at what it is about, or there is later news of it: it comes out of Notification Center. */
function dismiss(about: string): void {
  const note = byAbout.get(about);
  if (!note) return;
  forget(note);
  note.close();
}

/** In front and focused, even from behind another app or the Dock. */
export function reveal(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === "darwin") app.focus({ steal: true });
  win.focus();
}
