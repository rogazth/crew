import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  Notification,
  session,
  type OpenDialogOptions,
} from "electron";
import {
  installBrowser,
  registerBrowserIpc,
  registerFileIpc,
  registerFileScheme,
  serveFiles,
  offerBrowser,
  startBrowserMemoryTrace,
} from "./browser";
import { chromiumUserAgent } from "./browser/identity";
import { openExternal } from "./external";
import { release, sha } from "./build-info";
import { registerCarryIpc } from "./carry";
import { connectAgent, launchdStandIn, tailLog, unloadAgent, type AgentLink } from "./daemon-agent";
import { RELOAD_WINDOW_MS, RELOADS, tries, watchedApp } from "./recovery";
import { decideLaunch, translocated, TRANSLOCATED_NOTICE, type Outcome } from "./daemon-agent-plan";
import { LAYOUT_FILE, layoutFor, refusal } from "./layout-plan";
import { watchOwner } from "./owner";
import { appName, channelOf } from "./channel";
import { registerLinkIpc } from "./links/ipc";
import { registerLoginItemIpc } from "./login-item";
import { askBeforeQuit, holdsOpen, mayClose } from "./holdOpen";
import { beginLaunch, SETTLED_MS } from "./launch-guard";
import { buildMenu } from "./menu";
import { startMenuBar } from "./menu-bar";
import { openTarget, registerNotifyIpc } from "./notifications";
import { onMachinesChanged, registerRemoteIpc, remoteMachines } from "./remotes";
import { parseColorMode, type ColorMode } from "../src/lib/colorMode";
import { registerAppInfoIpc } from "./app-info";
import { installStagedOnQuit, watchForUpdates } from "./update";
import { iconCache } from "./icons";
import { ICON_SCHEME } from "../src/lib/icons";
import { errorText, initTrace, trace } from "./trace";
import { CHANNELS } from "../src/lib/browser/bridge";
import { TRACE_CHANNELS } from "../src/lib/trace";

type DaemonInfo = { url: string; token: string };
type OpenOptions = { multiple?: boolean; directory?: boolean };
// stderr is inherited, so the handle has no stream for it.
type Daemon = ChildProcessByStdio<Writable, Readable, null>;

let win: BrowserWindow | null = null;
// Dev (worktrees included) runs crewd as this process's child, on its own
// data dir, and stops it on quit. The packaged app connects to the
// LaunchAgent instead, and quitting leaves it running.
let agent: AgentLink | null = null;
let child: Daemon | null = null;
let info: DaemonInfo | null = null;
let stopping = false;
let restarts = 0;
let starting: Promise<void> | null = null;
// A daemon that ran this long before it died was stopped (`crew daemon
// restart`, a kill), not crash-looping, so it is started again even after
// the one restart a crash gets.
const STEADY_MS = 60_000;
let upSince = 0;
// A restart from Settings stops the child itself, so its exit is not a crash.
let restartingChild = false;

function crewdPath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, "crewd");
  return path.join(app.getAppPath(), "target/debug/crewd");
}

function daemonInfo(): DaemonInfo | null {
  return agent ? agent.info() : info;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function attempt(run: () => Promise<void>): Promise<Outcome> {
  try {
    await run();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: reason(error) };
  }
}

// Resolves to a notice for the user when this run could not use the
// LaunchAgent; throws only when there is no daemon at all.
async function connectDaemon(): Promise<string | null> {
  // CREW_E2E_AGENT: e2e takes the packaged app's way to crewd, a LaunchAgent,
  // with a stand-in for launchd.
  if (e2e && process.env.CREW_E2E_AGENT === "1") {
    const dataDir = app.getPath("userData");
    agent = await connectAgent(
      { crewd: crewdPath(), crew: "crew", dataDir, version: app.getVersion(), uid: 0, onNewDaemon: () => win?.reload(), onMismatch: () => {} },
      launchdStandIn(crewdPath(), dataDir),
    );
    return null;
  }
  if (!app.isPackaged) {
    await startDaemon().catch((error: unknown) => Promise.reject(new Error(`Could not start the background service: ${reason(error)}`)));
    return null;
  }
  const uid = process.getuid?.() ?? 0;
  const viaAgent: Outcome = translocated(process.resourcesPath)
    ? { ok: false, error: `The app runs from App Translocation (${process.resourcesPath})`, notice: TRANSLOCATED_NOTICE }
    : await attempt(async () => {
        agent = await connectAgent({
          crewd: crewdPath(),
          crew: path.join(process.resourcesPath, "crew"),
          dataDir: app.getPath("userData"),
          version: app.getVersion(),
          uid,
          // A crash launchd recovered from, or `crew daemon restart`: its PTYs are
          // gone, so the window starts over, as it does when dev restarts its child.
          onNewDaemon: () => win?.reload(),
          onMismatch: (message) => {
            if (Notification.isSupported()) new Notification({ title: "Background service", body: message }).show();
          },
          app: watchedApp(process.pid, process.execPath),
        });
      });
  let launch = decideLaunch(viaAgent);
  trace.info("daemon.decision", { run: launch.run, agent_ok: viaAgent.ok, error: viaAgent.ok ? undefined : errorText(viaAgent.error) });
  if (launch.run === "try-child") {
    if (!viaAgent.ok) console.error(`crewd LaunchAgent unavailable; running crewd as Crew's child: ${viaAgent.error}`);
    await unloadAgent(uid, app.getPath("userData"));
    const child = await attempt(startDaemon);
    launch = decideLaunch(viaAgent, child);
    trace.info("daemon.fallback", { run: launch.run, child_ok: child.ok, error: child.ok ? undefined : errorText(child.error) });
  }
  switch (launch.run) {
    case "agent":
    case "try-child":
      return null;
    case "child":
      return launch.notice;
    case "none":
      throw new Error(launch.dialog);
  }
}

// "Quit Crew and Stop Everything". In dev a plain quit already does this.
async function quitAndStopEverything(): Promise<void> {
  if (!(await mayClose())) return;
  for (const window of BrowserWindow.getAllWindows()) window.hide();
  await agent?.shutdown();
  app.quit();
}

// e2e loads the built renderer, so it never depends on (or talks to) whatever
// dev server holds the dev port, and it runs under the packaged app's policy.
const fromDist = app.isPackaged || process.env.CREW_RENDERER === "dist";
// CREW_E2E hides the window. On macOS the app is an accessory: it stays out of
// the Dock and does not activate when the window is created. `prohibited`
// cannot create windows. Without the variable the dev app shows as usual.
const e2e = process.env.CREW_E2E === "1";
// e2e plays no sound: specs finish turns and ring bells all day, in the background.
if (e2e) app.commandLine.appendSwitch("mute-audio");
// A shared worker is of no page: its sockets never come by `webRequest`, and one from `data:` says nobody's name, so it would reach what
// runs on this computer unasked. No page has them, nor any frame in it.
app.commandLine.appendSwitch("disable-blink-features", "SharedWorker");
// A dev build takes DevTools connections on CREW_CDP_PORT (scripts/app.mjs always
// sets one), so an agent can drive the window the maintainer has open, and the
// other way round. e2e attaches its own way.
if (!app.isPackaged && !e2e && process.env.CREW_CDP_PORT)
  app.commandLine.appendSwitch("remote-debugging-port", process.env.CREW_CDP_PORT);

// Two checkouts can run side by side: each takes its own dev port (CREW_PORT);
// scripts/app.mjs picks a free one for a git worktree.
const DEV_PORT = Number(process.env.CREW_PORT) || 1420;

function csp(): string {
  // `ws:` and not a host list: a remote crewd is any tailnet address, added
  // while the window is open, and a document's policy is fixed when it loads.
  const connect = fromDist ? "ws:" : `http://localhost:${DEV_PORT} ws:`;
  return [
    "default-src 'self'",
    fromDist ? "script-src 'self'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    // Vite's client waits in a blob: worker for a dev server that went away, then reloads the page.
    ...(fromDist ? [] : ["worker-src 'self' blob:"]),
    "style-src 'self' 'unsafe-inline'",
    // crew-file: is an image file tab's picture, served from the worktree it was opened from.
    // Google's favicon service answers from www.google.com by redirecting to a gstatic host.
    // crew-icon: is a connector's logo, from the app's cache (icons.ts).
    "img-src 'self' data: blob: crew-file: crew-icon: https://www.google.com https://*.gstatic.com",
    "font-src 'self' data:",
    // A sound or a video of a file tab, read a part at a time.
    "media-src 'self' blob: crew-file:",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-src 'none'",
  ].join("; ");
}

function allowedUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:" || protocol === "mailto:";
  } catch {
    return false;
  }
}

const DEV_ORIGIN = `http://127.0.0.1:${DEV_PORT}`;

function allowedNavigation(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!fromDist) return parsed.origin === DEV_ORIGIN;
    if (parsed.protocol !== "file:") return false;
    const root = pathToFileURL(path.join(app.getAppPath(), "dist")).href;
    return parsed.href === root || parsed.href.startsWith(`${root}/`);
  } catch {
    return false;
  }
}

function parseInfo(line: string): DaemonInfo | null {
  try {
    const parsed = JSON.parse(line) as DaemonInfo;
    if (typeof parsed.url === "string" && typeof parsed.token === "string") return parsed;
  } catch {
    return null;
  }
  return null;
}

/** What crewd says instead of the handshake when it cannot start, for whoever opened Crew to read. */
function parseFailure(line: string): string | null {
  try {
    const { error } = JSON.parse(line) as { error?: unknown };
    return typeof error === "string" ? error : null;
  } catch {
    return null;
  }
}

function ignoreStdout(proc: Daemon): void {
  proc.stdout.removeAllListeners();
  proc.stdout.resume();
}

function readInfo(proc: Daemon): Promise<DaemonInfo> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: proc.stdout });
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      lines.close();
      reject(error);
    };
    lines.on("line", (line) => {
      const why = parseFailure(line);
      if (why) fail(new Error(why));
      const parsed = parseInfo(line);
      if (!parsed || settled) return;
      settled = true;
      lines.close();
      ignoreStdout(proc);
      resolve(parsed);
    });
    proc.once("error", (error) => fail(error));
  });
}

function recover(error: unknown): Promise<void> {
  if (stopping) return Promise.resolve();
  if (restarts === 0 || (upSince > 0 && Date.now() - upSince > STEADY_MS)) {
    restarts = 1;
    trace.warn("daemon.child_restart", { error: errorText(error) });
    return startDaemon().then(() => {
      win?.reload();
    });
  }
  trace.error("daemon.child_gave_up", { error: errorText(error) });
  return Promise.reject(error instanceof Error ? error : new Error(String(error)));
}

async function startDaemon(): Promise<void> {
  const run = (async () => {
    const dir = app.getPath("userData");
    upSince = 0;
    const proc = spawn(crewdPath(), ["--data-dir", dir], {
      stdio: ["pipe", "pipe", "inherit"],
      detached: true,
    });
    child = proc;
    trace.info("daemon.child_spawn", { pid: proc.pid });
    const exited = new Promise<Error>((resolve) => {
      proc.once("exit", (code, signal) => {
        trace.info("daemon.child_exit", { pid: proc.pid, code, signal, expected: stopping || restartingChild });
        if (child === proc) child = null;
        resolve(new Error(`crewd exited ${code ?? ""}`.trim()));
      });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<Error>((resolve) => {
      timer = setTimeout(() => {
        trace.error("daemon.child_handshake_timeout", { pid: proc.pid });
        resolve(new Error(`crewd did not handshake within 10s.\nData directory: ${dir}`));
      }, 10_000);
    });
    const failed = Promise.race([exited, timedOut]).then((error) => Promise.reject(error));
    void failed.catch(() => {});
    try {
      info = await Promise.race([readInfo(proc), failed]);
      upSince = Date.now();
    } catch (error) {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM");
      await recover(error);
      return;
    } finally {
      if (timer) clearTimeout(timer);
    }
    void exited.then((error) => {
      if (stopping || restartingChild) return;
      void recover(error).catch((retryError) => {
        dialog.showErrorBox("The background service stopped", String(retryError));
        app.quit();
      });
    });
  })();
  starting = run;
  try {
    await run;
  } finally {
    if (starting === run) starting = null;
  }
}

async function stopDaemon(): Promise<void> {
  stopping = true;
  if (starting) await starting.catch(() => {});
  const proc = child;
  if (!proc) return;
  return new Promise((resolve) => {
    // crewd gives supervised processes one stop grace (5 s) and the PTY host
    // one more second before it exits.
    const timer = setTimeout(() => {
      console.error("crewd still running after SIGTERM; continuing quit");
      resolve();
    }, 8000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    proc.kill("SIGTERM");
  });
}

/** Settings' "Restart" for this Mac's crewd: the LaunchAgent's, or dev's child. */
async function restartLocalDaemon(): Promise<void> {
  trace.info("daemon.restart_requested", { via: agent ? "agent" : "child" });
  if (agent) return agent.restart();
  if (stopping) throw new Error("The app is quitting");
  if (starting) await starting.catch(() => {});
  restartingChild = true;
  try {
    const proc = child;
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      await new Promise<void>((resolve) => {
        // crewd's stop grace (5 s) and the PTY host's second, with room.
        const timer = setTimeout(() => {
          proc.kill("SIGKILL");
          resolve();
        }, 8000);
        proc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        proc.kill("SIGTERM");
      });
    }
    restarts = 0;
    await startDaemon();
  } finally {
    restartingChild = false;
  }
  // Its terminals are gone with it: the window starts over, as after a crash.
  win?.reload();
}

// Dev only: scripts/app.mjs rebuilds crewd when a crate changes; a new binary
// takes the child's place, as Settings' "Restart" would. Cargo replaces the
// file, so the directory is watched and the mtime tells a real build apart.
function restartOnRebuild(): void {
  const binary = crewdPath();
  let built = existsSync(binary) ? statSync(binary).mtimeMs : 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watcher = watch(path.dirname(binary), (_event, name) => {
    if (name !== path.basename(binary)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!existsSync(binary)) return;
      const mtime = statSync(binary).mtimeMs;
      if (mtime === built) return;
      built = mtime;
      console.log("crew: crewd rebuilt, restarting it");
      restartLocalDaemon().catch((error: unknown) => console.error("crewd restart:", error));
    }, 500);
  });
  app.once("will-quit", () => watcher.close());
}

/** The tail of this Mac's crewd.log. Dev's child writes to Crew's stderr and keeps none. */
async function localDaemonLogs(): Promise<string> {
  const file = path.join(app.getPath("userData"), "crewd.log");
  const text = await tailLog(file);
  if (!agent && text.startsWith("No log at")) return "The background service runs inside the app here and writes to its console, not to a file.";
  return text;
}

// Kept by main, not crewd, so the window opens in the mode before the renderer loads.
/** `layout.json` in a data dir that has none (crew_core::paths). */
function writeLayout(isRelease: boolean): void {
  const layout = layoutFor({
    release: isRelease,
    local: app.isPackaged && !release,
    home: homedir(),
    userData: process.env.CREW_USER_DATA,
    workDir: process.env.CREW_WORK_DIR,
  });
  const dir = app.getPath("userData");
  const file = path.join(dir, LAYOUT_FILE);
  if (!layout || existsSync(file)) return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(layout, null, 2)}\n`);
  } catch (error) {
    console.error(`[crew] ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const colorModeFile = () => path.join(app.getPath("userData"), "color-mode");

function readColorMode(): ColorMode {
  try {
    return parseColorMode(readFileSync(colorModeFile(), "utf8").trim());
  } catch {
    return parseColorMode(null);
  }
}

/** The canvas colour in each mode, so the window never flashes the other one. */
/** Centred on the header line of each of the window's layouts (src/shell/shell.css, --cy). */
const WINDOW_BUTTONS = { flat: { x: 16, y: 15 }, inset: { x: 16, y: 20 } };

const windowBackground = () => (nativeTheme.shouldUseDarkColors ? "#0f0f0f" : "#ffffff");

/* Prototype: on macOS the window is transparent over the native sidebar
   material and the page lets it through the chrome. A transparent window
   cannot turn opaque later, and an opaque background colour set on it would
   make its page opaque too, so it never gets one. */
const vibrant = process.platform === "darwin";
const vibrancyOptions = vibrant
  ? ({ backgroundColor: "#00000000", transparent: true, vibrancy: "sidebar", visualEffectState: "active" } as const)
  : null;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 520,
    // A 0×0 window, or one moved off screen, changes layout or still activates
    // the app. Hidden keeps 1280×800. A native open dialog has nothing to
    // attach to while this stays hidden: dialog-open shows the window for
    // that call. The dialog is not stubbed.
    show: !e2e,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: WINDOW_BUTTONS.inset,
    backgroundColor: windowBackground(),
    ...vibrancyOptions,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Pages are <webview>s so the app's own overlays can sit on top of them.
      // Each one is vetted and hardened in installBrowser before it attaches.
      webviewTag: true,
    },
  });
  installBrowser(win);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => {
    if (!allowedNavigation(event.url)) event.preventDefault();
  });
  win.webContents.on("will-redirect", (event) => {
    if (!allowedNavigation(event.url)) event.preventDefault();
  });
  if (fromDist) {
    void win.loadFile(path.join(app.getAppPath(), "dist/index.html"));
  } else {
    void win.loadURL(DEV_ORIGIN);
  }
  watchRenderer(win.webContents);
  holdsOpen(win);
  win.on("unresponsive", () => trace.warn("window.unresponsive"));
  win.on("responsive", () => trace.info("window.responsive"));
  win.on("closed", () => {
    win = null;
  });
}

// Shared by every window this run makes, so closing one and opening another
// does not reset a renderer that keeps dying.
const reloads = tries(RELOADS, RELOAD_WINDOW_MS);

/**
 * A window whose page went without closing (an agent's `pkill` matched it,
 * it crashed, it ran out of memory) is blank until something loads it again:
 * that is done here. A page that keeps dying asks the user instead.
 */
function watchRenderer(contents: Electron.WebContents): void {
  contents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit" || contents.isDestroyed()) return;
    if (reloads.take(Date.now())) {
      trace.warn("window.reload", { reason: details.reason, exit_code: details.exitCode });
      contents.reload();
      return;
    }
    trace.error("window.reload_gave_up", { reason: details.reason, exit_code: details.exitCode, reloads: RELOADS });
    const owner = BrowserWindow.fromWebContents(contents);
    const ask = {
      type: "warning" as const,
      message: "The window keeps closing unexpectedly.",
      detail: "Your sessions and bots keep working in the background.",
      buttons: ["Try again", "Quit"],
      defaultId: 0,
      cancelId: 0,
    };
    void (owner ? dialog.showMessageBox(owner, ask) : dialog.showMessageBox(ask)).then(({ response }) => {
      if (response === 1) return app.quit();
      reloads.reset();
      if (!contents.isDestroyed()) contents.reload();
    });
  });
}

/**
 * A SIGTERM is how a script stops a process, and the ones that reach Crew are
 * rarely meant for it: an agent's `pkill -f` whose pattern matched it. Left to
 * Electron it quits as if the user had, and crewd would leave it closed. Taken
 * here it exits as a kill, still watched, and crewd opens it again. Only once
 * ready: until then Electron's own handler runs after this one and wins.
 * Ctrl-C and a closed terminal (SIGINT, SIGHUP) are still a person quitting.
 */
function exitWatchedOnSigterm(): void {
  process.on("SIGTERM", () => {
    trace.warn("app.signal", { signal: "SIGTERM" });
    trace.flush();
    app.exit(128 + 15);
  });
}

/**
 * What brings the app or a part of it down, written before it goes. None of
 * this changes what happens: a throw still shows Electron's error box (the
 * monitor only watches), and a rejection that nobody handles is still
 * printed and survived, as Electron does without a listener.
 */
function watchProcessFailures(): void {
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    trace.error("main.uncaught", { origin, error: errorText(error), stack: error instanceof Error ? error.stack : undefined });
  });
  process.on("unhandledRejection", (reason) => {
    trace.error("main.unhandled_rejection", { error: errorText(reason), stack: reason instanceof Error ? reason.stack : undefined });
    // A listener replaces Electron's own warning; print it as it would have.
    console.error("UnhandledPromiseRejectionWarning:", reason);
  });
  app.on("render-process-gone", (_event, _contents, details) => {
    trace.error("renderer.gone", { reason: details.reason, exit_code: details.exitCode });
  });
  app.on("child-process-gone", (_event, details) => {
    trace.error("child_process.gone", {
      type: details.type,
      reason: details.reason,
      exit_code: details.exitCode,
      name: details.name,
      service: details.serviceName,
    });
  });
  // Last chance to write what is buffered, on any exit that runs handlers.
  process.on("exit", () => trace.flush());
}

function registerIpc(): void {
  ipcMain.handle("daemon-info", () => {
    const current = daemonInfo();
    if (!current) throw new Error("The background service is not running");
    return current;
  });
  ipcMain.handle("dialog-open", async (event, opts: OpenOptions = {}) => {
    const target = BrowserWindow.fromWebContents(event.sender) ?? win ?? undefined;
    // The real dialog. A hidden window cannot parent it, so that run shows.
    if (target && !target.isVisible()) target.show();
    const options: OpenDialogOptions = {
      properties: [opts.directory ? "openDirectory" : "openFile", ...(opts.multiple ? (["multiSelections"] as const) : [])],
    };
    const { canceled, filePaths } = target
      ? await dialog.showOpenDialog(target, options)
      : await dialog.showOpenDialog(options);
    if (canceled || filePaths.length === 0) return null;
    if (opts.multiple) return filePaths;
    return filePaths[0] ?? null;
  });
  ipcMain.handle("home-dir", () => homedir());
  // The window's events: over IPC and not the WebSocket, which may be what is failing.
  // Only the app's own window: a page in a webview has no say in the trace.
  ipcMain.on(TRACE_CHANNELS.window, (event, records: unknown) => {
    if (win && event.sender === win.webContents) trace.window(records);
  });
  // The window's own zoom, for the chrome and chats; terminals and pages zoom themselves.
  ipcMain.handle("app-zoom", (event, delta: number) => {
    const contents = event.sender;
    const level = delta === 0 ? 0 : Math.min(3, Math.max(-3, contents.getZoomLevel() + delta * 0.5));
    contents.setZoomLevel(level);
  });
  ipcMain.on("window-buttons", (event, layout: unknown) => {
    if (process.platform !== "darwin" || !win || event.sender !== win.webContents) return;
    win.setWindowButtonPosition(layout === "flat" ? WINDOW_BUTTONS.flat : WINDOW_BUTTONS.inset);
  });
  ipcMain.handle("color-mode-get", () => nativeTheme.themeSource);
  ipcMain.handle("color-mode-set", (_event, raw: string) => {
    const mode = parseColorMode(raw);
    nativeTheme.themeSource = mode;
    writeFileSync(colorModeFile(), mode);
  });
  ipcMain.handle("open-url", async (_event, url: string) => {
    if (!allowedUrl(url)) return;
    await openExternal(url);
  });
  registerNotifyIpc(() => win, createWindow);
  registerBrowserIpc();
  registerFileIpc();
  registerCarryIpc();
  registerRemoteIpc(daemonInfo, { restart: restartLocalDaemon, logs: localDaemonLogs });
  registerLoginItemIpc();
  registerLinkIpc();
  registerAppInfoIpc();
}

registerFileScheme([{ scheme: ICON_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }]);
// Only the published release runs on the installed app's userData, where crewd
// keeps its database and socket: any other build there would drive the installed
// app's sessions. A dev build takes "Crew Dev"; a package built here (npm run
// app:build, a bare electron-builder) is "Crew Local", which the name also gives
// a keychain key of its own.
// CREW_USER_DATA points either at a data set of its own, like the seeded one;
// scripts/app.mjs points a git worktree at a folder inside it, so removing the
// worktree removes its database. The release ignores it: started from a dev
// terminal, it would open that checkout's data.
const local = app.isPackaged && !release;
const refused = refusal(e2e, process.env.CREW_USER_DATA);
if (refused) {
  console.error(refused);
  app.exit(1);
}
// The name also keys the app's item in the login keychain: each build its own.
app.setName(appName(channelOf(app.isPackaged, release)));
// Pages see plain Chromium (browser/identity.ts). Only the fallback reaches every frame
// and worker; with a session's agent, a frame of another site still says Electron.
app.userAgentFallback = chromiumUserAgent(app.userAgentFallback);
// An e2e app outlives a spec killed on a timeout unless it watches for that.
const owner = Number(process.env.CREW_E2E_OWNER_PID);
if (e2e && owner > 1) watchOwner(owner, () => app.exit(1));
if (!(app.isPackaged && release))
  app.setPath(
    "userData",
    process.env.CREW_USER_DATA || path.join(app.getPath("appData"), local ? "Crew Local" : "Crew Dev"),
  );
// What an e2e run's pages download stays in its sandbox.
if (e2e) app.setPath("downloads", path.join(app.getPath("userData"), "Downloads"));
// Before crewd reads it, and only once: the folders a data dir works in are
// part of the environment, fixed when it is made.
writeLayout(app.isPackaged && release);
// One window per userData, so dev, local and release builds each run once. A
// second launch on the same data would start a second crewd there; it only
// brings the first one forward. crewd refuses a folder in use as well.
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0);
else {
  initTrace(path.join(app.getPath("userData"), "trace"));
  trace.info("app.start", {
    version: app.getVersion(),
    sha,
    channel: channelOf(app.isPackaged, release),
    packaged: app.isPackaged,
    e2e,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    pid: process.pid,
  });
  watchProcessFailures();
  startBrowserMemoryTrace();
}
app.setAboutPanelOptions({ applicationName: app.getName(), applicationVersion: app.getVersion(), version: sha });
if (e2e && process.platform === "darwin") app.setActivationPolicy("accessory");
// The sandboxed HOME has no login keychain; remote tokens go through a mock one.
if (e2e) app.commandLine.appendSwitch("use-mock-keychain");

// A second Crew on this data dir hands over to the first: it would run a
// second watchdog over the same crewd, or a second child daemon.
app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } else if (daemonInfo()) {
    createWindow();
  }
});

app.whenReady().then(async () => {
  if (!primary) return;
  const launch = beginLaunch(app.getPath("userData"));
  app.once("will-quit", launch.settle);
  ipcMain.handle(CHANNELS.safeStart, () => launch.safeStart);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // The window's documents only. Main's own fetches go through this session
    // too, and a remote file's preview passes on what they got.
    if (details.resourceType !== "mainFrame" && details.resourceType !== "subFrame") {
      callback({});
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp()],
      },
    });
  });
  serveFiles(session.defaultSession);
  const icons = iconCache({ dir: path.join(app.getPath("userData"), "icons"), fetch: (url, init) => net.fetch(url, init) });
  session.defaultSession.protocol.handle(ICON_SCHEME, (request) => icons.serve(request));
  nativeTheme.themeSource = readColorMode();
  nativeTheme.on("updated", () => {
    if (!vibrant) win?.setBackgroundColor(windowBackground());
  });
  Menu.setApplicationMenu(buildMenu({ quitAndStopEverything: () => void quitAndStopEverything() }));
  registerIpc();
  let notice: string | null;
  try {
    notice = await connectDaemon();
  } catch (error) {
    dialog.showErrorBox("Could not start", reason(error));
    app.quit();
    return;
  }
  if (!app.isPackaged && !e2e && process.env.CREW_RUST_WATCH !== "0") restartOnRebuild();
  // Only an app crewd watches: anything else would just die.
  if (agent && app.isPackaged && !e2e) exitWatchedOnSigterm();
  createWindow();
  setTimeout(launch.settle, SETTLED_MS).unref();
  if (launch.safeStart && Notification.isSupported()) {
    new Notification({ title: "Closed unexpectedly while starting", body: "Your pages wait until you open them." }).show();
  }
  // The menu bar extra opens a session the way a banner's click does.
  if (!e2e) startMenuBar((target) => openTarget(() => win, createWindow, target));
  // Crew works as before; the user only needs to know quitting stops things.
  if (notice && Notification.isSupported()) new Notification({ title: "Background service", body: notice }).show();
  // Agents drive pages through main, over connections of its own, and only while the window says they may.
  const offered = offerBrowser({ info: daemonInfo, machines: () => remoteMachines(daemonInfo), onMachinesChanged });
  app.once("will-quit", () => offered.stop());
  watchForUpdates(() => {
    if (!win) createWindow();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// A release the user downloaded but did not restart into goes in as Crew closes.
app.on("will-quit", installStagedOnQuit);
app.on("will-quit", () => {
  trace.info("app.will_quit");
  trace.flush();
});

// Before the ones that let go of something.
askBeforeQuit();
let released = false;
app.on("before-quit", (event) => {
  if (event.defaultPrevented) return;
  trace.info("app.quit", { daemon: agent ? "agent" : child ? "child" : "none" });
  // Packaged: crewd and everything it runs stay up; the app only lets go.
  // crewd hears it first, so it leaves the app closed rather than opening it
  // again as it would after a kill.
  if (agent) {
    if (released) return;
    released = true;
    event.preventDefault();
    void agent.release().finally(() => app.quit());
    return;
  }
  if (stopping || (!child && !starting)) return;
  event.preventDefault();
  void stopDaemon().then(() => app.quit());
});
