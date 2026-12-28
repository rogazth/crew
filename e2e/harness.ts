// Launches the real app under Playwright: the built renderer, the debug crewd,
// and a sandbox that stands in for the user's machine. HOME, XDG_CONFIG_HOME
// (and with it userData, `config/Crew Dev`) and the git repos all live in one
// short temporary directory: crewd's Unix socket sits in userData, and a long
// path fails with "path must be shorter than SUN_LEN". A fake `claude` in
// $HOME/.local/bin, where crewd looks first, plays the provider CLI.
//
// A machine reached over ssh (`addRemote`, `enableSsh`) is this Mac again, behind
// a private sshd the harness runs for the spec: loopback only, a free port, its
// own keys, public key auth, as the current user. `ssh` is the sandbox's own
// (e2e/bin/ssh, with that sshd's config), so ~/.ssh is neither read nor written,
// and the machine's shell has a home of its own under the sandbox.
//
// A spec finds what it checks by role and accessible name (getByRole,
// getByLabel, getByText) or by a `data-*` hook the component sets for it
// (`[data-composer]`, `[data-work-trigger]`), never by a style class (`.ds-*`,
// `.crew-*`, Tailwind's), a bare tag (`textarea`, `p`, `img`) or the DOM's
// shape (xpath, `..`, a sibling): those change with the look, and the test
// breaks though what it checks did not. A tag may narrow a hook
// (`button[data-nav]`), never stand in for one. A hook names one thing: no
// selector lists (`a, b`), and two controls each carry their own. What a
// third-party widget draws (CodeMirror's `.cm-*`, xterm's `.xterm*`, Electron's
// `webview`) is reached through the helpers below, and so is a locator more
// than one spec needs.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { appendFile, chmod, constants as fsConstants, copyFile, mkdir, readdir, symlink, mkdtemp, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { connect as tcpConnect, createServer as createTcpServer, type AddressInfo, type Server, type Socket } from "node:net";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { _electron, type ElectronApplication, type Locator, type Page } from "playwright-core";
import type { DaemonInfo } from "../src/lib/host.ts";
import type { Session, Workspace } from "../src/lib/types.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// In Node the electron package exports the path to its binary.
const ELECTRON: string = createRequire(import.meta.url)("electron");
const FAKE_CLAUDE = path.join(ROOT, "e2e/bin/claude");
const FAKE_CODEX = path.join(ROOT, "e2e/bin/codex");
const FAKE_OPENCODE = path.join(ROOT, "e2e/bin/opencode");
const FAKE_GROK = path.join(ROOT, "e2e/bin/grok");
const SSH_WRAPPER = path.join(ROOT, "e2e/bin/ssh");
/** The app a run built for itself (scripts/e2e.mjs). */
const APP = process.env.CREW_E2E_APP ?? ROOT;
const run = promisify(execFile);

export type Modifier = "Shift" | "Control" | "Alt" | "Meta";

/** The app's command modifier, as Playwright spells it: ⌘ on macOS, Ctrl elsewhere. */
export const MOD: Modifier = process.platform === "darwin" ? "Meta" : "Control";

export type Repo = { name: string; files?: Record<string, string> };

export type LaunchOptions = {
  /**
   * A sandbox from an earlier launch, to relaunch on the same data. The caller
   * owns it: it is kept on close, and no workspace is seeded into it.
   */
  dir?: string;
  /**
   * Git repos made under `repos/` and opened as workspaces, the first one
   * active. Defaults to one repo, `app`. Ignored with `dir`.
   */
  repos?: (string | Repo)[];
  /**
   * How the app runs crewd: as its child, as dev does (the default), or as the
   * packaged app does, a LaunchAgent that outlives it (launchd stood in for).
   * The harness stops an agent's crewd on close.
   */
  daemon?: "child" | "agent";
  /**
   * A bot made from the window speaks first, as the app ships. Off by default (`CREW_NO_GREETING=1`), so a spec
   * that makes a bot through the dialog finds its chat empty.
   */
  greeting?: boolean;
  /** Whether agents may use the window's browser (src/state/browserForAgents.ts): here they may, unless a spec says no. As the app ships it is off. */
  browserForAgents?: boolean;
};

export type Crew = {
  app: ElectronApplication;
  window: Page;
  /** The sandbox root: `home/`, `config/`, `repos/`. */
  root: string;
  home: string;
  /** Electron's userData, where crewd keeps its database and socket. */
  userData: string;
  /** Where crewd makes worktrees: the sandbox's data dir has no layout.json, so its work dir is inside it. */
  worktrees: string;
  /** Workspaces seeded at launch, in order; the first is the active one. */
  workspaces: Workspace[];
  /**
   * A crewd RPC over the harness's own connection. When crewd restarts (the app
   * brings it back once after a crash, on a new port and token), the next call
   * connects to the new one.
   */
  request<T = unknown>(method: string, params?: object): Promise<T>;
  /** Reloads the window, as ⌘⇧R does, and waits for it to paint. */
  reload(): Promise<void>;
  /** Runs git with the sandbox's HOME, so its .gitconfig applies. Resolves to trimmed stdout. */
  git(cwd: string, ...args: string[]): Promise<string>;
  /** A real git repo with one commit, under `repos/`. */
  makeRepo(name: string, files?: Record<string, string>): Promise<string>;
  /** Opens `dir` as a workspace, makes it active and reloads the window onto it. */
  addWorkspace(dir: string, name?: string): Promise<Workspace>;
  /**
   * Every launch of the fake claude so far, oldest first. Crew's own probe of
   * the account's fast mode (see `isFastModeProbe`) is left out: it is not
   * a session's.
   */
  claudeLaunches(): Promise<ClaudeLaunch[]>;
  /**
   * Quits the app the way a user does and launches it again on the same data.
   * The sandbox passes to the new Crew: close that one, not this. `between`
   * runs while the app is down, on the data as the quit left it.
   */
  restart(between?: () => Promise<void>): Promise<Crew>;
  close(): Promise<void>;
};

export type ClaudeLaunch = { argv: string[]; cwd: string; pid: number; at: number };

/**
 * crewd asks the CLI for the account's fast-mode state with a launch of its
 * own (crates/crew-core/src/provider_session.rs, `probe_claude_fast_mode`), in
 * the home folder, when it starts and whenever the reading is a day old. The
 * only launch that passes `--settings {"fastMode":true}` and no session.
 */
function isFastModeProbe(launch: ClaudeLaunch): boolean {
  const at = launch.argv.indexOf("--settings");
  return at >= 0 && launch.argv[at + 1] === '{"fastMode":true}' && !launch.argv.includes("--session-id") && !launch.argv.includes("--resume");
}

export async function launchCrew(opts: LaunchOptions = {}): Promise<Crew> {
  return launch(opts, opts.dir === undefined);
}

/** Names the spec process a sandbox belongs to, until it is deleted or kept. */
const OWNER_FILE = "owner.pid";

/**
 * Deletes the sandboxes of specs that were killed before they could: each
 * names its spec's pid, and one whose spec is gone is nobody's. A kept
 * sandbox (E2E_KEEP) no longer names one and stays.
 */
async function sweepDeadSandboxes(): Promise<void> {
  const names = await readdir("/tmp").catch(() => [] as string[]);
  for (const name of names.filter((entry) => entry.startsWith("ce-"))) {
    const root = path.join("/tmp", name);
    const pid = Number(await readFile(path.join(root, OWNER_FILE), "utf8").catch(() => ""));
    if (pid > 1 && !alive(pid)) await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** `owns`: the sandbox is deleted on close, unless a restart handed it on. */
async function launch(opts: LaunchOptions, owns: boolean): Promise<Crew> {
  if (opts.dir === undefined) await sweepDeadSandboxes();
  // Resolved, as crewd and git spell it: /tmp is /private/tmp on macOS.
  const root = opts.dir ?? (await realpath(await mkdtemp("/tmp/ce-")));
  if (opts.dir === undefined) {
    await writeFile(path.join(root, OWNER_FILE), String(process.pid));
    // scripts/e2e.mjs checks, once the run ends, that nothing names it any more.
    if (process.env.CREW_E2E_RUN_LOG) await appendFile(process.env.CREW_E2E_RUN_LOG, `${root}\n`);
  }
  const home = path.join(root, "home");
  const config = path.join(root, "config");
  const repos = path.join(root, "repos");
  const userData = path.join(config, "Crew Dev");
  const env = sandboxEnv(home, config);
  if (opts.greeting) delete env.CREW_NO_GREETING;
  const agent = opts.daemon === "agent";

  let handedOff = false;
  const cleanup = async () => {
    if (!owns || handedOff) return;
    await stopSshd(root);
    if (process.env.E2E_KEEP === "1") {
      await unlink(path.join(root, OWNER_FILE)).catch(() => {});
      console.log(`e2e: kept ${root}`);
    } else await rm(root, { recursive: true, force: true, maxRetries: 3 });
  };

  const git = async (cwd: string, ...args: string[]) => {
    const { stdout } = await run("git", args, { cwd, env });
    return stdout.trim();
  };
  const makeRepo = async (name: string, files: Record<string, string> = { "README.md": `# ${name}\n` }) => {
    const dir = path.join(repos, name);
    await mkdir(dir, { recursive: true });
    for (const [file, contents] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), contents);
    }
    await git(dir, "init", "--quiet");
    await git(dir, "add", "--all");
    await git(dir, "commit", "--quiet", "--message", "initial");
    return dir;
  };

  const seeded: string[] = [];
  try {
    await prepareSandbox(home, config, repos);
    if (!opts.dir) {
      for (const repo of opts.repos ?? ["app"]) {
        const { name, files } = typeof repo === "string" ? { name: repo, files: undefined } : repo;
        seeded.push(await makeRepo(name, files));
      }
    }
  } catch (error) {
    await cleanup();
    throw error;
  }

  let app: ElectronApplication;
  try {
    // executablePath keeps Playwright's loader out, and with it the Chromium
    // switches it appends (no background throttling among them): the app runs
    // as it ships. Linux has no usable sandbox under Xvfb. CREW_E2E hides the
    // window; a restart comes back through this same launch.
    app = await _electron.launch({
      executablePath: ELECTRON,
      args: [APP, ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
      // E2E_DEV_PORT: the renderer from a running Vite dev server, as `npm run app` loads it.
      env: {
        ...env,
        ...(process.env.E2E_DEV_PORT ? { CREW_PORT: process.env.E2E_DEV_PORT, CREW_RENDERER: "" } : { CREW_RENDERER: "dist" }),
        CREW_E2E: "1",
        ...(agent ? { CREW_E2E_AGENT: "1" } : {}),
      },
    });
  } catch (error) {
    await cleanup();
    throw error;
  }

  let rpc: Rpc | null = null;
  let closed = false;
  const shutdown = async () => {
    if (closed) return;
    closed = true;
    rpc?.close();
    await quit(app, async () => {
      if (agent) await stopAgentDaemon(userData);
      await killStragglers(home);
      await closeSshMasters(userData);
    });
  };
  const close = async () => {
    await shutdown();
    await cleanup();
  };
  const restart = async (between?: () => Promise<void>) => {
    await shutdown();
    await between?.();
    handedOff = true;
    return launch({ ...opts, dir: root }, owns);
  };

  try {
    const page = await app.firstWindow();
    const windowHandle = await app.browserWindow(page);
    try {
      const hidden = await windowHandle.evaluate((win) => win.isVisible() === false);
      if (!hidden) throw new Error("the e2e window is visible");
    } finally {
      await windowHandle.dispose();
    }
    // The first window can still be on about:blank, before the preload runs.
    await page.waitForFunction(() => Boolean(window.crewHost));
    // It is read as the window opens, so one that has it already is left as it is.
    const turned = await page.evaluate((on) => {
      const key = "crew:browserForAgents";
      const other = localStorage.getItem(key) !== on;
      if (other) localStorage.setItem(key, on);
      return other;
    }, opts.browserForAgents === false ? "off" : "on");
    const info = await page.evaluate(() => {
      if (!window.crewHost) throw new Error("the preload did not expose crewHost");
      return window.crewHost.daemonInfo();
    });
    rpc = await rpcFor(page, info);
    const { request } = rpc;
    const reload = async () => {
      await page.reload();
      await ready(page);
    };

    const addWorkspace = async (dir: string, name = path.basename(dir)) => {
      const created = await request<Workspace>("workspace_create", { name, path: dir });
      await request("active_workspace_set", { id: created.id });
      // The renderer read the workspace list before this one existed.
      await page.reload();
      await ready(page);
      return created;
    };

    const workspaces: Workspace[] = [];
    if (seeded.length > 0) {
      for (const dir of seeded) {
        workspaces.push(await request<Workspace>("workspace_create", { name: path.basename(dir), path: dir }));
      }
      await request("active_workspace_set", { id: workspaces[0]!.id });
      // The specs read sessions under their worktree's heading; the app's own default groups by status.
      await request("state_set", { key: "sidebar:prefs", value: JSON.stringify({ groupBy: "worktree" }) });
      // With no workspace yet it opened on making one, and a reload would leave it so.
      await page.evaluate(() => sessionStorage.removeItem("crew:new-workspace"));
      await page.reload();
    } else {
      // The specs mean their first repo by the first one. The window makes its Home on its own, before that or after it.
      const all = await request<Workspace[]>("workspace_list");
      workspaces.push(...all.filter((one) => !one.home), ...all.filter((one) => one.home));
      if (turned) await page.reload();
    }
    await ready(page);

    const claudeLaunches = async () => {
      const log = await readFile(path.join(home, "fake-claude.log"), "utf8").catch(() => "");
      return log
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as ClaudeLaunch)
        .filter((launch) => !isFastModeProbe(launch));
    };

    return {
      app,
      window: page,
      root,
      home,
      userData,
      worktrees: path.join(userData, "work", "worktrees"),
      workspaces,
      request,
      reload,
      git,
      makeRepo,
      addWorkspace,
      claudeLaunches,
      restart,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** The window is up once the sidebar shows the workspace's places. */
async function ready(page: Page): Promise<void> {
  await page.getByRole("navigation", { name: "Places" }).waitFor({ state: "visible" });
}

/**
 * The machine's environment with the user taken out: HOME and the XDG folders
 * point into the sandbox, and PATH holds the sandbox's bins and the system's,
 * never the user's own (~/.local/bin there holds real provider CLIs).
 */
function sandboxEnv(home: string, config: string): NodeJS.ProcessEnv {
  const system = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];
  // A run from inside a Crew session must not reach that session's daemon.
  const { CREW_SOCKET: _socket, CREW_TOKEN: _token, ...machine } = process.env;
  return {
    ...machine,
    HOME: home,
    XDG_CONFIG_HOME: config,
    XDG_DATA_HOME: path.join(home, ".local/share"),
    XDG_STATE_HOME: path.join(home, ".local/state"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    // macOS resolves appData without HOME, so a dev build would land in the user's own "Crew Dev".
    CREW_USER_DATA: path.join(config, "Crew Dev"),
    PATH: [path.join(home, ".local/bin"), path.join(home, "bin"), ...system].join(":"),
    SHELL: "/bin/bash",
    // Only the sandbox's .gitconfig: nothing from the machine's /etc/gitconfig.
    GIT_CONFIG_NOSYSTEM: "1",
    // macOS resolves appData from the account, not $HOME, so without this the
    // app would open the user's real `Crew Dev` database.
    CREW_DATA_DIR: path.join(config, "Crew Dev"),
    // The spec's own process: the app and every crewd it starts outside a
    // child's stdin end with it, even when the spec is killed mid-test.
    CREW_E2E_OWNER_PID: String(process.pid),
    // crewd looks for CLIs only on this PATH: the machine's Homebrew and login
    // shell hold the real codex and opencode.
    CREW_SANDBOX: "1",
    // A bot made through the dialog does not speak first unless the spec asks (`greeting`).
    CREW_NO_GREETING: "1",
  };
}

async function prepareSandbox(home: string, config: string, repos: string): Promise<void> {
  const bin = path.join(home, ".local/bin");
  await mkdir(bin, { recursive: true });
  await mkdir(path.join(home, "bin"), { recursive: true });
  await mkdir(config, { recursive: true });
  await mkdir(repos, { recursive: true });
  const gitconfig = path.join(home, ".gitconfig");
  if (!existsSync(gitconfig)) {
    await writeFile(
      gitconfig,
      "[user]\n\tname = Crew E2E\n\temail = e2e@crew.invalid\n[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n",
    );
  }
  // `node` for fake CLIs and scripts run in the sandbox: this one, since PATH
  // leaves out wherever the machine keeps its own.
  const node = path.join(home, "bin/node");
  if (!existsSync(node)) await symlink(process.execPath, node);
  // The default browser. On Linux Electron runs `xdg-open` from PATH; on macOS
  // it would open the user's browser, so e2e writes this log itself. One URL a line.
  const opener = path.join(home, "bin/xdg-open");
  if (!existsSync(opener)) {
    await writeFile(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${path.join(home, "xdg-open.log")}"\n`);
    await chmod(opener, 0o755);
  }
  // `ssh` with the sandbox's config when a spec started its sshd (see enableSsh).
  const ssh = path.join(home, "bin/ssh");
  await writeFile(ssh, await readFile(SSH_WRAPPER, "utf8"));
  await chmod(ssh, 0o755);
  // The fake runs on this Node too, named outright.
  const claude = path.join(bin, "claude");
  const source = await readFile(FAKE_CLAUDE, "utf8");
  await writeFile(claude, source.replace(/^#!.*\n/, `#!${process.execPath}\n`));
  await chmod(claude, 0o755);
}

/**
 * Puts the fake Codex (e2e/bin/codex) first on the sandbox's PATH. Specs that
 * leave it out get no `codex` at all, or their own stand-in.
 */
export async function installFakeCodex(crew: Crew): Promise<void> {
  const codex = path.join(crew.home, ".local/bin/codex");
  const source = await readFile(FAKE_CODEX, "utf8");
  await writeFile(codex, source.replace(/^#!.*\n/, `#!${process.execPath}\n`));
  await chmod(codex, 0o755);
}

/** Puts the fake Grok (e2e/bin/grok), which signs in and runs a bot's turns, first on the sandbox's PATH. */
export async function installFakeGrok(crew: Crew): Promise<void> {
  const grok = path.join(crew.home, ".local/bin/grok");
  const source = await readFile(FAKE_GROK, "utf8");
  await writeFile(grok, source.replace(/^#!.*\n/, `#!${process.execPath}\n`));
  await chmod(grok, 0o755);
}

/**
 * Puts the fake opencode 2.x (e2e/bin/opencode, an `opencode serve` that
 * answers each turn "Done: <last line>") first on the sandbox's PATH, for the
 * specs that start an opencode session.
 */
export async function installFakeOpencode(crew: Crew): Promise<void> {
  const bin = path.join(crew.home, ".local/bin");
  await mkdir(bin, { recursive: true });
  const opencode = path.join(bin, "opencode");
  await writeFile(opencode, await readFile(FAKE_OPENCODE, "utf8"));
  await chmod(opencode, 0o755);
}

/** `afterExit` runs once the app's process is gone, before Playwright lets go of it. */
async function quit(app: ElectronApplication, afterExit: () => Promise<void>): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) {
    await afterExit();
    return;
  }
  const exited = new Promise<boolean>((resolve) => proc.once("exit", () => resolve(true)));
  // app.quit() runs before-quit, which stops crewd first. The evaluate may not
  // come back: the process can be gone before it answers.
  void app.evaluate(({ app }) => app.quit()).catch(() => {});
  const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), 15_000).unref());
  if (await Promise.race([exited, timeout])) {
    await afterExit();
    await app.close().catch(() => {});
    return;
  }
  console.error("e2e: the app did not quit within 15s; killing it");
  proc.kill("SIGKILL");
  await exited;
  await afterExit();
  // crewd exits on its own once its stdin, the dead app's pipe, closes.
}

/** The LaunchAgent's crewd, which quitting the app leaves running, stopped as `crew daemon stop` does. */
async function stopAgentDaemon(userData: string): Promise<void> {
  const file = await readFile(path.join(userData, "daemon.json"), "utf8").catch(() => "");
  const pid = file ? (JSON.parse(file) as { pid?: number }).pid : undefined;
  if (pid === undefined) return;
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  // crewd gives its processes a 5 s stop grace and the PTY host one more second.
  for (let waited = 0; alive() && waited < 8000; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (alive()) {
    console.error(`e2e: the LaunchAgent's crewd ${pid} outlived SIGTERM; killing it`);
    process.kill(pid, "SIGKILL");
  }
}

/**
 * Fake CLIs still running once the app is gone. None should be: crewd ends
 * its terminals. One that outlived it (the terminal it holds never hung up)
 * would keep the sandbox and the app's inherited pipes open, so the harness
 * ends it and says so.
 */
async function killStragglers(home: string): Promise<void> {
  const log = await readFile(path.join(home, "fake-claude.log"), "utf8").catch(() => "");
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  let left = log
    .split("\n")
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as ClaudeLaunch).pid)
    .filter(alive);
  // The hangup crewd's exit sends takes a moment to land.
  for (let waited = 0; left.length > 0 && waited < 2000; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    left = left.filter(alive);
  }
  for (const pid of left) {
    console.error(`e2e: fake claude ${pid} outlived the app; killing it`);
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

/**
 * The ssh connections the app left open to a machine: a command's connection waits five minutes for
 * the next (ControlPersist), past the app quitting. Each is asked to exit through its control socket.
 */
async function closeSshMasters(userData: string): Promise<void> {
  const dir = path.join(userData, "tmp/ssh");
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    await run("/usr/bin/ssh", ["-o", `ControlPath="${path.join(dir, name)}"`, "-O", "exit", "127.0.0.1"]).catch(() => {});
  }
}

type Rpc = { request: Crew["request"]; close(): void };
type Connection = Rpc & { url: string; open(): boolean };

/**
 * The harness's RPC, which follows crewd across a restart: once the socket
 * closes, the next call asks the main process for the daemon it runs now and
 * connects there. The main process keeps the dead daemon's info until the new
 * one handshakes, so a url that did not change is waited out.
 */
async function rpcFor(page: Page, info: DaemonInfo): Promise<Rpc> {
  let current: Promise<Connection> = connect(info);
  let stopped = false;
  const reconnect = async (dead: string): Promise<Connection> => {
    const until = Date.now() + 30_000;
    let last: unknown = null;
    while (Date.now() < until) {
      try {
        const next = await page.evaluate(() => window.crewHost!.daemonInfo());
        if (next.url !== dead) return await connect(next);
      } catch (error) {
        last = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`crewd did not come back within 30s${last instanceof Error ? `: ${last.message}` : ""}`);
  };
  const request = async <T>(method: string, params: object = {}): Promise<T> => {
    if (stopped) throw new Error("the harness closed its crewd connection");
    const held = current;
    let connection = await held;
    if (!connection.open()) {
      // Calls that find the socket closed together share one reconnect.
      if (current === held) {
        const dead = connection;
        current = reconnect(dead.url);
        // A failed attempt is not kept: the next call tries again.
        current.catch(() => {
          current = Promise.resolve(dead);
        });
      }
      connection = await current;
    }
    return connection.request<T>(method, params);
  };
  return {
    request,
    close: () => {
      stopped = true;
      void current.then((connection) => connection.close()).catch(() => {});
    },
  };
}

// Same framing as the renderer's transport: authenticate, then JSON requests
// matched to responses by id. Events and binary terminal frames are ignored.
async function connect(info: DaemonInfo): Promise<Connection> {
  const ws = new WebSocket(info.url);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error(`could not reach crewd at ${info.url}`)), { once: true });
  });
  ws.send(JSON.stringify({ auth: info.token }));

  type Waiter = { resolve(value: unknown): void; reject(error: Error): void };
  const pending = new Map<number, Waiter>();
  let nextId = 1;
  ws.addEventListener("message", (message: MessageEvent) => {
    if (typeof message.data !== "string") return;
    const parsed = JSON.parse(message.data) as { id?: number; ok?: boolean; result?: unknown; error?: string };
    if (parsed.id === undefined) return;
    const waiter = pending.get(parsed.id);
    if (!waiter) return;
    pending.delete(parsed.id);
    if (parsed.ok) waiter.resolve(parsed.result);
    else waiter.reject(new Error(parsed.error ?? "request failed"));
  });
  ws.addEventListener("close", () => {
    for (const waiter of pending.values()) waiter.reject(new Error("crewd closed the connection"));
    pending.clear();
  });

  const request = <T>(method: string, params: object = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`${method} timed out`));
      }, 30_000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  return { request, close: () => ws.close(), url: info.url, open: () => ws.readyState === WebSocket.OPEN };
}

/** The pid of the crewd the app runs now, found by the data directory it was given. */
export async function crewdPid(crew: Crew): Promise<number> {
  const { stdout } = await run("pgrep", ["-f", `crewd --data-dir ${crew.userData}$`]).catch(() => ({ stdout: "" }));
  const pids = stdout.split("\n").filter(Boolean).map(Number);
  if (pids.length !== 1) throw new Error(`expected one crewd for ${crew.userData}, found ${JSON.stringify(pids)}`);
  return pids[0]!;
}

/** The sessions of a workspace, as crewd stores them. */
export function sessions(crew: Crew, workspaceId: string): Promise<Session[]> {
  return crew.request<Session[]>("session_list", { workspaceId });
}

/**
 * The user comes back to the window from another app, which is when the app
 * re-reads what may have changed outside it (git worktrees, among others).
 * Xvfb has no window manager to move focus between windows, so neither
 * BrowserWindow.blur/focus nor a click makes the page see it; the event the
 * app listens for is sent to the page instead.
 */
export async function returnToWindow(crew: Crew): Promise<void> {
  await crew.window.evaluate(() => {
    window.dispatchEvent(new FocusEvent("blur"));
    window.dispatchEvent(new FocusEvent("focus"));
  });
}

type Truthy<T> = Exclude<T, null | undefined | false | 0 | "">;

/**
 * Runs `fn` while no other spec of this run writes the Mac's clipboard: there
 * is one for the whole machine, and specs run three at a time. The lock is a
 * folder beside the run's log, so it goes with the run.
 */
export async function withSystemClipboard<T>(fn: () => Promise<T>): Promise<T> {
  const log = process.env.CREW_E2E_RUN_LOG;
  if (!log) return fn();
  const lock = path.join(path.dirname(log), "clipboard.lock");
  const until = Date.now() + 120_000;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() >= until) throw new Error("another spec held the clipboard for two minutes");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

/** Polls until `fn` returns something truthy, retrying through throws. */
export async function waitFor<T>(
  fn: () => T | Promise<T>,
  { timeout = 10_000, interval = 50, message }: { timeout?: number; interval?: number; message?: string } = {},
): Promise<Truthy<T>> {
  const until = Date.now() + timeout;
  let last: unknown;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value as Truthy<T>;
      last = value;
    } catch (error) {
      last = error;
    }
    if (Date.now() >= until) {
      const detail = last instanceof Error ? last.message : JSON.stringify(last);
      throw new Error(`${message ?? "waitFor"}: gave up after ${timeout}ms; last: ${detail}`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

/** A worktree's line in the sidebar panel, by the label it shows (its branch). */
export function worktreeHeader(crew: Crew, label: string): Locator {
  return crew.window
    .locator("[data-sidebar-panel] button[data-nav][aria-expanded]")
    .filter({ has: crew.window.getByText(label, { exact: true }) });
}

/** The start screen in the worktree named `label`, from its line's + in the sidebar panel. */
export async function startInWorktree(crew: Crew, label: string): Promise<void> {
  await crew.window
    .locator("[data-sidebar-panel]")
    .getByRole("button", { name: `New session in ${label}`, exact: true })
    .click();
}

export type GitWorktree = { path: string; branch: string | null };

/** `git worktree list --porcelain`, one { path, branch } per worktree; branch is the full ref. */
export async function gitWorktrees(crew: Crew, repo: string): Promise<GitWorktree[]> {
  const porcelain = await crew.git(repo, "worktree", "list", "--porcelain");
  return porcelain.split("\n\n").map((block) => {
    const lines = block.split("\n");
    const at = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length) ?? "";
    const branch = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length) ?? null;
    return { path: at, branch };
  });
}

/** Every local branch of `repo`, sorted. */
export async function gitBranches(crew: Crew, repo: string): Promise<string[]> {
  const out = await crew.git(repo, "for-each-ref", "--format=%(refname)", "refs/heads");
  return out.split("\n").filter(Boolean).sort();
}

/**
 * The tab ids of the strip on screen, in order. A blank tab is a seat waiting
 * for its pick, not a tab of its own: left out, so waiting for a new tab waits
 * for what was picked in it.
 */
export function stripTabIds(crew: Crew): Promise<string[]> {
  return crew.window
    .locator('[data-tab-strip] [role="tab"][data-tab-id]:not([data-tab-id^="blank:"])')
    .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("data-tab-id") ?? ""));
}

/** A strip as crewd keeps it (`tabs:<context>`), or null when none was saved. `recent` is newest first. */
export async function savedStrip(
  crew: Crew,
  context: string,
): Promise<{ ids: string[]; activeId: string | null; recent: string[] } | null> {
  const raw = await crew.request<string | null>("state_get", { key: `tabs:${context}` });
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { tabs: { id: string }[]; activeId: string | null; recent?: string[] };
  return { ids: parsed.tabs.map((tab) => tab.id), activeId: parsed.activeId, recent: parsed.recent ?? [] };
}

/** The texts the kit paints as errors (a field's, a dialog's failure) inside `scope`. */
export async function errorsIn(scope: Locator): Promise<string[]> {
  const texts = await scope.locator("[data-error]").allInnerTexts();
  return texts.map((text) => text.trim()).filter(Boolean);
}

/**
 * An app chord (⌘N, ⌥⌘N, ⌘,…). Off macOS the command key is Ctrl, and a
 * focused terminal takes Ctrl chords as control characters (terminalKeys.ts
 * hands every one of them to xterm), so there the chord is pressed with the
 * terminal let go, as a user would click out of it first.
 */
export async function pressChord(crew: Crew, chord: string): Promise<void> {
  if (process.platform !== "darwin") {
    await crew.window.evaluate(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.closest(".xterm")) focused.blur();
    });
  }
  await crew.window.keyboard.press(chord);
}

/** ⌘K, the one door into the palette, then the tab asked for: Files and Commands have no chord of their own. */
export async function openPalette(crew: Crew, tab: "Chats" | "Files" | "Workspaces" | "Commands"): Promise<void> {
  await pressChord(crew, `${MOD}+k`);
  const palette = crew.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("tab", { name: tab, exact: true }).click();
}

/** New worktree from ⌘K's Commands, the only way in: it has no chord. */
export async function openNewWorktree(crew: Crew): Promise<void> {
  await openPalette(crew, "Commands");
  const palette = crew.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("textbox", { name: "Search" }).fill("New worktree");
  await palette.getByRole("button", { name: /^New worktree/ }).first().click();
  await palette.waitFor({ state: "detached" });
}

/** New worktree, the branch typed over the dialog's "feat/", ↵: the dialog closes once the worktree exists. */
export async function newWorktree(crew: Crew, branch: string): Promise<void> {
  const page = crew.window;
  await openNewWorktree(crew);
  const input = page.getByRole("textbox", { name: "Branch" });
  await input.waitFor();
  await input.fill(branch);
  await input.press("Enter");
  await input.waitFor({ state: "detached" });
}

/** Settings › Connectors, from the rail's gear: the app's connectors live among its settings. */
export async function openConnectorSettings(crew: Crew): Promise<void> {
  await workspaceRail(crew).getByRole("button", { name: "Settings", exact: true }).click();
  await crew.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Connectors" }).click();
  await crew.window.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
}

/**
 * The workspace's Services page, from its row under the workspace's name in the sidebar.
 */
export async function openServices(crew: Crew): Promise<void> {
  await crew.window.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("button", { name: /^Services/ }).click();
  await crew.window.getByRole("heading", { name: "Services", level: 1 }).waitFor();
}

/**
 * A session with no message yet, opened in the window. ⌘N and the sidebar "+"
 * open a start screen and make the session on its first send, so a blank one
 * is made in crewd, as the app would, then read and opened from its row.
 * `worktree` is the folder it works in; null, the main checkout.
 */
export async function newSession(crew: Crew, workspaceId: string, worktree: string | null = null): Promise<Session> {
  // What the start screen would pick: the default agent saved in Settings, else Claude with full access.
  const raw = await crew.request<string | null>("settings_get", { key: "providers:default" });
  const saved = { provider: "claude", model: "", effort: "", access: "full", ...(JSON.parse(raw ?? "{}") as object) };
  const made = await crew.request<Session>("session_create", {
    workspaceId,
    kind: "terminal",
    name: "New session",
    provider: saved.provider,
    model: saved.model,
    ...(saved.effort ? { effort: saved.effort } : {}),
    description: "",
    autonomy: saved.access,
    worktree,
  });
  // crewd tells every window of a session it makes.
  const row = sessionRow(crew, made);
  await waitFor(async () => (await row.count()) > 0, { message: "the new session reaches the sidebar" });
  // Its sortable wrapper reads aria-disabled when the list is not draggable, which Playwright takes for a disabled button.
  await row.first().click({ force: true });
  await composerOf(crew, made).waitFor();
  return made;
}

/**
 * ⌘N, then `text` typed in the new session's chat and sent. ⌘N makes the
 * session in the folder on screen and opens its chat; its CLI starts on the
 * send. Returns the session `list` gains.
 */
export async function startChat(
  crew: Crew,
  text: string,
  list: () => Promise<Session[]>,
): Promise<Session> {
  const known = new Set((await list()).map((row) => row.id));
  await newTabPick(crew, "Session");
  const session = await waitFor(async () => (await list()).find((row) => row.kind === "terminal" && !known.has(row.id)), {
    message: "the blank tab's Session row makes the session",
  });
  const field = composerOf(crew, session);
  await field.fill(text);
  await field.press("Enter");
  return session;
}

/** The field of the blank tab on screen. */
export function newTabField(crew: Crew): Locator {
  return crew.window.locator("input[aria-label='Open a tab']:visible");
}

/** The strip's plus, an address typed into the blank tab it opens, ↵: the page opens in the blank tab's seat. */
export async function openAddress(crew: Crew, address: string): Promise<void> {
  await crew.window.getByRole("button", { name: /^New tab/ }).click();
  const field = newTabField(crew);
  await field.fill(address);
  await crew.window.getByRole("option", { name: /^Open /, selected: true }).waitFor();
  await field.press("Enter");
}

/**
 * ⌘T, once the blank tab's field has the keys. It takes focus a frame after
 * it is on screen: a key pressed in between goes to what had focus, the
 * terminal behind it, and the blank tab never hears it.
 */
export async function openNewTab(crew: Crew): Promise<Locator> {
  await pressChord(crew, `${MOD}+t`);
  const field = newTabField(crew);
  await waitFor(() => field.evaluate((input) => input === document.activeElement), {
    message: "the blank tab takes the keys",
    interval: 10,
  });
  return field;
}

/**
 * The strip's plus, then a kind of tab by its name, ready for ↵: "Session",
 * "Terminal", "Browser", "Incognito" or "Bot". The plus, not ⌘T: a page that
 * holds the keyboard keeps synthetic keys. Without `enter`, the caller presses
 * it, to time what follows.
 */
export async function newTabPick(crew: Crew, kind: string, { enter = true }: { enter?: boolean } = {}): Promise<void> {
  await crew.window.getByRole("button", { name: /^New tab/ }).click();
  const field = newTabField(crew);
  await waitFor(() => field.evaluate((input) => input === document.activeElement), {
    message: "the blank tab takes the keys",
    interval: 10,
  });
  await field.fill(kind);
  await crew.window.getByRole("option", { name: new RegExp(`^${kind}`), selected: true }).waitFor();
  if (enter) await crew.window.keyboard.press("Enter");
}

/** A shell in the tab on screen, from the blank tab's Terminal row. */
export async function openShell(crew: Crew): Promise<void> {
  await newTabPick(crew, "Terminal");
  await waitFor(
    () =>
      crew.window.evaluate(() =>
        [...document.querySelectorAll<HTMLTextAreaElement>(".xterm-helper-textarea")].some(
          (area) => area.closest("[hidden]") === null && area.getClientRects().length > 0,
        ),
      ),
    { message: "the shell's terminal is on screen" },
  );
}

/** The field one writes a message in, in a page: a plain one as a chat opens, and one that draws lists and tags right after. */
export function messageField(scope: Page | Locator): Locator {
  return scope.getByRole("form", { name: "Message" }).locator("[data-write]");
}

/** The words of that field, as they are kept: what it draws of them is something else. */
export function wordsOf(field: Locator): Promise<string> {
  return field.evaluate((element) => (element as HTMLTextAreaElement).value);
}

/**
 * The message box of the chat on screen, or of `session`'s once its tab is.
 * Tabs that are not on screen stay mounted, hidden.
 */
export function composerOf(crew: Crew, session?: Session): Locator {
  if (session) return crew.window.locator(`form[data-session="${session.id}"] .cm-content:visible`);
  return crew.window.locator("form[data-composer] .cm-content:visible");
}

/** The editable text of the CodeMirror editor inside `scope`. */
export function editorIn(scope: Page | Locator): Locator {
  return scope.locator(".cm-content");
}

/** The lines CodeMirror draws inside `scope`, one element per line of text. */
export function editorLines(scope: Page | Locator): Locator {
  return scope.locator(".cm-line");
}

/**
 * The text of the document a CodeMirror editor holds, from its `editorIn` or
 * `composerOf`: what was typed, a chip as the text it stands for. The lines
 * on screen draw a chip as its label, so `innerText` cannot say.
 */
export function editorText(field: Locator): Promise<string> {
  return field.evaluate((content) => {
    type Tile = { root?: { view?: { state: { doc: { toString(): string } } } } };
    const view = (content as HTMLElement & { cmTile?: Tile }).cmTile?.root?.view;
    if (!view) throw new Error("not a CodeMirror editor's content");
    return view.state.doc.toString();
  });
}

/** The box a CodeMirror editor inside `scope` scrolls in. */
export function editorScrollerIn(scope: Page | Locator): Locator {
  return scope.locator(".cm-scroller");
}

/** The note (markdown) editor on screen. */
export function noteEditor(crew: Crew): Locator {
  return editorIn(crew.window.locator("[data-note-editor]")).filter({ visible: true });
}

/** The box a code file scrolls in: the CodeView's own root, inside the code editor's host. */
export function codeScrollerIn(scope: Page | Locator): Locator {
  return scope.locator("[data-code-editor] > :first-child");
}

/** The xterm terminals inside `scope`. */
export function terminalIn(scope: Page | Locator): Locator {
  return scope.locator(".xterm");
}

/** The cells xterm paints inside `scope`, without its scrollbar and padding. */
export function terminalScreenIn(scope: Page | Locator): Locator {
  return scope.locator(".xterm-screen");
}

/** What xterm marks inside `scope` while a link is under the pointer: it shows the hand over it. */
export function terminalOnLinkIn(scope: Page | Locator): Locator {
  return scope.locator(".xterm-cursor-pointer");
}

/** The web pages (Electron `webview`s) inside `scope`. */
export function webviewIn(scope: Page | Locator): Locator {
  return scope.locator("webview");
}

const RAIL = 'nav[aria-label="Workspaces"][data-sidebar-rail]';

/** The rail of workspaces down the window's left edge. */
export function workspaceRail(crew: Crew): Locator {
  return crew.window.locator(RAIL);
}

/** The id a machine gives itself, which names it to the one that keeps the shared list. This Mac's without `remote`. */
export async function nodeOf(crew: Crew, remote?: RemoteDaemon): Promise<string> {
  const { node } = await (remote ? remoteRequest<{ node: string }>(remote, "central_status") : crew.request<{ node: string }>("central_status"));
  return node;
}

/** Waits until the window counts a machine as on, or as off. Nothing on screen says it: a session's row does, when there is one. */
export async function machineIs(crew: Crew, name: string, state: "on" | "off"): Promise<void> {
  const reads = `${name}=${state === "on" ? "online" : "offline"}`;
  await waitFor(async () => (await workspaceRail(crew).getAttribute("data-machines"))?.split(";").includes(reads) ?? false, {
    message: `${name} is ${state}`,
    timeout: 20_000,
  });
}

/** A workspace's mark in the rail, by its name. */
export function workspaceMark(crew: Crew, name: string): Locator {
  return workspaceRail(crew).locator(`button[data-nav][aria-label="${name}"]`);
}

/**
 * A line of the chat on screen (a paragraph of a reply, a note, what was sent),
 * by the whole of its text when `text` is a string. Tabs that are not on screen
 * stay mounted, hidden.
 */
export function chatLine(crew: Crew, text: string | RegExp): Locator {
  const whole = typeof text === "string" ? new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) : text;
  return crew.window.locator("[data-message]:visible").getByText(whole);
}

/** The chat on screen has no turn running: with an empty field, its round button is not Stop. */
export async function turnOver(crew: Crew): Promise<void> {
  await waitFor(async () => (await crew.window.locator("[data-composer]:visible [data-stop]").count()) === 0, { message: "the turn is over" });
}

/** Types `text` in the chat on screen, once its turn is over, and sends it. */
export async function sendInChat(crew: Crew, text: string): Promise<void> {
  await turnOver(crew);
  const field = composerOf(crew);
  await field.fill(text);
  await waitFor(() => crew.window.getByRole("button", { name: "Send", exact: true }).isEnabled(), { message: "the composer can send" });
  await field.press("Enter");
}

/** A session's row in the sidebar panel, by the name it shows. */
export function sessionRow(crew: Crew, target: string | Session): Locator {
  // Every new session is called "New session": a Session picks its row by id.
  if (typeof target !== "string") return crew.window.locator(`[data-sidebar-panel] button[data-session="${target.id}"]`);
  return crew.window
    .locator("[data-sidebar-panel] button[data-session]")
    .filter({ has: crew.window.getByText(target, { exact: true }) });
}

/** A session's pill in the tab strip on screen. */
export function sessionTab(crew: Crew, session: Session): Locator {
  return crew.window.locator(`[data-tab-strip] [role="tab"][data-tab-id*="${session.id}"]`);
}

/**
 * What the status light inside `scope` says: "Working", "Unread", "Needs
 * input", "Error", or "Idle" when it draws none (a read, resting session).
 */
export async function lightIn(scope: Locator): Promise<string> {
  // One read of the DOM: a count and then a getAttribute would race the light
  // going out (Working → Idle removes it), and getAttribute then waits 30s for
  // an element that is gone, which outlasts any waitFor sampling this.
  const labels = await scope
    .locator('[role="img"][aria-label]')
    .evaluateAll((lights) => lights.map((light) => light.getAttribute("aria-label") ?? ""));
  return labels[0] || "Idle";
}

/** A session's status as crewd stores it, or null once it is gone. */
export async function storedStatus(crew: Crew, id: string): Promise<Session["status"] | null> {
  const row = await crew.request<Session | null>("session_get", { id });
  return row?.status ?? null;
}

/** Types a line into the terminal on screen and submits it. */
export async function typeInTerminal(crew: Crew, line: string): Promise<void> {
  await waitFor(
    () =>
      crew.window.evaluate(() => {
        const shown = [...document.querySelectorAll<HTMLTextAreaElement>(".xterm-helper-textarea")].find(
          (area) => area.closest("[hidden]") === null && area.getClientRects().length > 0,
        );
        shown?.focus();
        return shown !== undefined && document.activeElement === shown;
      }),
    { message: "a terminal on screen takes the keys" },
  );
  await crew.window.keyboard.type(line);
  await crew.window.keyboard.press("Enter");
}

/**
 * Samples `check` for `ms` and throws on the first sample that fails: for what
 * must stay true for a while, not merely become true.
 */
export async function holdsFor(
  ms: number,
  check: () => Promise<boolean | string> | boolean | string,
  message: string,
): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const verdict = await check();
    if (verdict !== true) {
      throw new Error(`${message}${typeof verdict === "string" ? `: ${verdict}` : ""} (after ${ms - (until - Date.now())}ms)`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** What went to the default browser (the fake `xdg-open`), oldest first. */
export async function externalOpens(crew: Crew): Promise<string[]> {
  const log = await readFile(path.join(crew.home, "xdg-open.log"), "utf8").catch(() => "");
  return log.split("\n").filter(Boolean);
}

/** Held while a spec signs in: Crew listens on one fixed port, and specs run at once. */
export async function signInTurn(): Promise<() => Promise<void>> {
  for (;;) {
    const lock = createServer();
    const held = await new Promise<boolean>((resolve) => {
      lock.once("error", () => resolve(false));
      lock.listen(17898, "127.0.0.1", () => resolve(true));
    });
    if (held) return () => new Promise<void>((resolve) => lock.close(() => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Runs `signIn` with a person at the browser, for a fake service whose consent
 * redirects at once: what Crew opens there is fetched, which follows the
 * redirect back to Crew's listener.
 */
export async function approvingSignIns<T>(crew: Crew, signIn: () => Promise<T>): Promise<T> {
  const release = await signInTurn();
  let seen = (await externalOpens(crew)).length;
  const timer = setInterval(async () => {
    const opened = await externalOpens(crew);
    for (const url of opened.slice(seen)) {
      if (new URL(url).pathname.endsWith("/authorize") && new URL(url).hostname === "127.0.0.1") void fetch(url).catch(() => {});
    }
    seen = Math.max(seen, opened.length);
  }, 100);
  try {
    return await signIn();
  } finally {
    clearInterval(timer);
    await release();
  }
}

export type PageServer = {
  /** `http://127.0.0.1:<port>`, no trailing slash. */
  origin: string;
  /** Paths requested so far (GETs of pages, not favicons), oldest first. */
  requests: string[];
  close(): Promise<void>;
};

/**
 * A local web server, the only web the sandbox has: each path answers a page
 * titled by `titles[path]` (or the path itself), and every request is kept.
 */
export async function servePages(titles: Record<string, string> = {}): Promise<PageServer> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const at = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (at === "/favicon.ico") {
      response.writeHead(404).end();
      return;
    }
    requests.push(at);
    const title = titles[at] ?? at;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><title>${title}</title><h1>${title}</h1>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The account the sandbox's sshd lets in: the current user, since it cannot run as another. */
export const SSH_USER = userInfo().username;

type Sshd = { port: number; child: ChildProcess; machineHome: string };
/** One sshd per sandbox, for as long as its spec runs. */
const sshds = new Map<string, Sshd>();

/**
 * What a machine reached over ssh sees: its own home, beside the sandbox's, with the fake CLIs
 * and the stand-ins for the services a Linux machine has (e2e/bin/systemctl and the rest).
 */
export function machineHomeOf(crew: Pick<Crew, "root">): string {
  return path.join(crew.root, "machine");
}

/**
 * Makes `ssh` work from this sandbox to "a machine" on 127.0.0.1, with nothing of the real account's
 * touched: a private sshd (the system's, started by its path) listening on a free high port of the
 * loopback, as the current user, with host and client keys made here and public key auth only. The sandbox's
 * `ssh` (e2e/bin/ssh, first on PATH) runs the system ssh with the config written here: that port, that key,
 * a known_hosts of its own. What sshd starts sees the machine's home and PATH, not the account's (server
 * side `SetEnv`), so nothing the machine writes lands in the real home. The sshd and the guard that watches
 * the spec die with it; the guard stops sshd when the spec's pid is gone, however it went.
 */
export async function enableSsh(crew: Pick<Crew, "root" | "home">): Promise<{ user: string; port: number; machineHome: string }> {
  const have = sshds.get(crew.root);
  if (have && have.child.exitCode === null) return { user: SSH_USER, port: have.port, machineHome: have.machineHome };
  const dir = path.join(crew.root, "ssh");
  await mkdir(dir, { recursive: true });
  const machineHome = machineHomeOf(crew);
  await prepareSandbox(machineHome, path.join(crew.root, "config"), path.join(crew.root, "repos"));
  // What a Linux machine has and a Mac does not: systemd's user manager, as far as Crew asks of it.
  for (const name of ["systemctl", "loginctl", "journalctl", "tailscale"]) {
    const stand = path.join(machineHome, "bin", name);
    await writeFile(stand, await readFile(path.join(ROOT, "e2e/bin", name), "utf8"));
    await chmod(stand, 0o755);
  }
  const host = path.join(dir, "host_key");
  const client = path.join(dir, "client_key");
  for (const key of [host, client]) {
    if (!existsSync(key)) await run("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "crew-e2e", "-f", key]);
  }
  await writeFile(path.join(dir, "authorized_keys"), await readFile(`${client}.pub`, "utf8"));
  const port = await freePort();
  // Not /usr/local: that is where this Mac's Homebrew and Tailscale are, and a machine reached over ssh has neither.
  const system = ["/usr/sbin", "/usr/bin", "/sbin", "/bin"];
  const machinePath = [path.join(machineHome, ".local/bin"), path.join(machineHome, "bin"), ...system].join(":");
  await writeFile(
    path.join(dir, "sshd_config"),
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${host}`,
      `PidFile ${path.join(dir, "sshd.pid")}`,
      `AuthorizedKeysFile ${path.join(dir, "authorized_keys")}`,
      `AllowUsers ${SSH_USER}`,
      "AuthenticationMethods publickey",
      "PubkeyAuthentication yes",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "PermitRootLogin no",
      "UsePAM no",
      // The files are the current user's own, in a temporary folder.
      "StrictModes no",
      // The tunnel's -L forwards, nothing else.
      "AllowTcpForwarding local",
      "GatewayPorts no",
      "X11Forwarding no",
      "PermitUserEnvironment no",
      // Wins over the account's HOME and PATH, and over anything the client sends.
      `SetEnv HOME=${machineHome} PATH=${machinePath} XDG_CONFIG_HOME=${path.join(machineHome, ".config")} CREW_SANDBOX=1 CREW_E2E_OWNER_PID=${process.pid}`,
      "",
    ].join("\n"),
  );
  // The client's side: only this key, only this known_hosts, and none of the account's agent or config.
  await mkdir(path.join(crew.home, ".e2e-ssh"), { recursive: true });
  await writeFile(
    path.join(crew.home, ".e2e-ssh/config"),
    [
      "Host 127.0.0.1",
      `  Port ${port}`,
      `  IdentityFile ${client}`,
      "  IdentitiesOnly yes",
      "  IdentityAgent none",
      `  UserKnownHostsFile ${path.join(dir, "known_hosts")}`,
      "  GlobalKnownHostsFile /dev/null",
      "",
    ].join("\n"),
  );
  // sshd, and a shell beside it that ends it when the spec's process is gone: a spec killed on a timeout never stops it.
  const log = path.join(dir, "sshd.log");
  const guard = spawn(
    "/bin/sh",
    [
      "-c",
      '/usr/sbin/sshd -D -e -f "$1" -E "$2" & sshd=$!; while kill -0 "$3" 2>/dev/null && kill -0 "$sshd" 2>/dev/null; do sleep 1; done; kill "$sshd" 2>/dev/null; wait',
      "sh",
      path.join(dir, "sshd_config"),
      log,
      String(process.pid),
    ],
    { stdio: "ignore" },
  );
  guard.unref();
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (await listeningOn(port)) break;
    if (guard.exitCode !== null || Date.now() > deadline) {
      const said = await readFile(log, "utf8").catch(() => "");
      guard.kill("SIGTERM");
      throw new Error(`the sandbox's sshd did not start on port ${port}: ${said.trim().split("\n").slice(-5).join(" | ")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  sshds.set(crew.root, { port, child: guard, machineHome });
  // Whatever Crew runs there writes under HOME (an install, a wipe): it must be the machine's, never the account's.
  const home = await run("/usr/bin/ssh", ["-F", path.join(crew.home, ".e2e-ssh/config"), "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-l", SSH_USER, "127.0.0.1", "echo $HOME"]).then(
    (done) => done.stdout.trim(),
  );
  if (home !== machineHome) {
    await stopSshd(crew.root);
    throw new Error(`the sandbox's sshd gave a shell HOME=${home}, not ${machineHome}`);
  }
  return { user: SSH_USER, port, machineHome };
}

/**
 * An install uploads the Linux build of crewd from `target/linux/crewd-linux-<arch>` (electron/remotes.ts,
 * `linuxBinary`). The machine here is this Mac, so that file is a copy of the debug crewd, put there for
 * the spec and taken away after. A real cross-built crewd already there is left alone and nothing is
 * staged: it cannot run on this machine, and `null` says so.
 */
export async function stageMachineBinary(): Promise<{ unstage(): Promise<void> } | null> {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const file = path.join(ROOT, "target/linux", `crewd-linux-${arch}`);
  if (existsSync(file)) return null;
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await copyFile(path.join(ROOT, "target/debug/crewd"), file, fsConstants.COPYFILE_EXCL | fsConstants.COPYFILE_FICLONE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return null;
    throw error;
  }
  return { unstage: () => rm(file, { force: true }) };
}

async function stopSshd(root: string): Promise<void> {
  const sshd = sshds.get(root);
  sshds.delete(root);
  if (!sshd || sshd.child.exitCode !== null) return;
  const exited = new Promise((resolve) => sshd.child.once("exit", resolve));
  const pid = Number(await readFile(path.join(root, "ssh/sshd.pid"), "utf8").catch(() => ""));
  // The sshd this sandbox started (its pid file), then the guard that watched it.
  if (pid > 1) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  sshd.child.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3_000))]);
}

function listeningOn(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = tcpConnect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

export type RemoteDaemon = {
  /** The machine's id in Crew, once `addTo` paired it. */
  id: string;
  name: string;
  port: number;
  /**
   * The port the window dials: this Mac's end of the ssh tunnel to the machine (its sockets' URLs
   * carry it), which reaches the daemon's port, or the delaying proxy's in front of it.
   */
  dialPort: number;
  token: string;
  dataDir: string;
  /** Stops the daemon, as a machine going away does. */
  stop(): Promise<void>;
  /** Starts it again on the same port and data. */
  start(): Promise<void>;
  /** Loses the network to it, with the daemon still up, until `link(true)`. Needs `latencyMs`. */
  link(up: boolean): void;
};

/**
 * A second crewd, `crewd serve` on loopback, standing in for a machine on the
 * tailnet: its own database, the sandbox's HOME and PATH (so the fake claude
 * is the one it runs), and the token it writes under its data directory. It is
 * added to Crew's address book the way Settings would, and the window reloads.
 * `direct` dials it with no tunnel, as one on the tailnet, which is what the
 * other machines need to reach a vault: 127.1 is loopback by a name Crew
 * doesn't take for one. `before` runs with it serving and Crew not knowing it:
 * what it had made on its own.
 */
export async function addRemote(
  crew: Crew,
  name = "devbox",
  opts: {
    latencyMs?: number;
    direct?: boolean;
    env?: Record<string, string>;
    before?: (remote: Pick<RemoteDaemon, "port" | "token">) => Promise<void>;
  } = {},
): Promise<RemoteDaemon> {
  // A Linux with no keyring still has a sandbox to keep its tokens in.
  if (process.platform === "linux") await crew.app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true));
  // The machine is reached through an ssh tunnel, as a real one without Tailscale is.
  if (!opts.direct) await enableSsh(crew);
  const dataDir = path.join(crew.root, `remote-${name}`);
  await mkdir(dataDir, { recursive: true });
  const port = await freePort();
  const env = sandboxEnv(crew.home, path.join(crew.root, "config"));
  Object.assign(env, opts.env);
  let child: ChildProcess | null = null;
  const start = async () => {
    // A spec killed on a timeout never reaches stop(): the daemon goes with it.
    const owner = ["--exit-with-pid", String(process.pid)];
    const proc = spawn(process.env.E2E_REMOTE_CREWD ?? path.join(ROOT, "target/debug/crewd"), ["serve", "--listen", `127.0.0.1:${port}`, "--data-dir", dataDir, ...owner], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    child = proc;
    await new Promise<void>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("exit", (code) => reject(new Error(`crewd serve exited ${code}`)));
      proc.stdout?.once("data", () => resolve());
    });
    proc.removeAllListeners("exit");
    proc.stdout?.resume();
  };
  const stop = async () => {
    const proc = child;
    child = null;
    if (!proc || proc.exitCode !== null) return;
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    proc.kill("SIGTERM");
    await exited;
  };
  await start();
  const token = (await readFile(path.join(dataDir, "token"), "utf8")).trim();
  if (opts.before)
    await opts.before({ port, token }).catch(async (error: unknown) => {
      await stop();
      throw error;
    });
  // Crew dials the delaying proxy when there is one; the harness's own RPCs go straight.
  const proxy = opts.latencyMs ? await delayProxy(port, opts.latencyMs) : null;
  const stopAll = async () => {
    await stop();
    proxy?.drop();
  };
  // A daemon left serving would hold the test run open.
  const row = await crew.window
    .evaluate((input) => window.crewHost!.remotes!.add(input), {
      id: "",
      name,
      host: opts.direct ? "127.1" : "127.0.0.1",
      port: proxy?.port ?? port,
      user: SSH_USER,
      token,
    })
    .catch(async (error: unknown) => {
      await stopAll();
      throw error;
    });
  await crew.reload();
  // Opens the tunnel if it is not up; it keeps these ports while the app runs.
  const dialled = new URL(await crew.window.evaluate((id) => window.crewHost!.remotes!.endpoint(id), row.id));
  const link = (up: boolean) => {
    if (!proxy) throw new Error("only a machine with latencyMs has a link to cut");
    proxy.link(up);
  };
  return { id: row.id, name, port, dialPort: Number(dialled.port), token, dataDir, stop: stopAll, start, link };
}

/** One RPC straight to the remote daemon, the way a second window would. */
/**
 * A workspace on `remote` over a folder there, as ones made before workspaces had folders of their own, gone to:
 * the setup for what runs in a remote folder. ⌘O makes them with no folder.
 */
export async function openFolderOn(crew: Crew, remote: RemoteDaemon, dir: string, name = path.basename(dir)): Promise<Workspace> {
  const workspace = await remoteRequest<Workspace>(remote, "workspace_create", { name, path: dir });
  await crew.reload();
  const mark = workspaceMark(crew, name);
  await mark.waitFor({ timeout: 15_000 });
  await mark.click();
  return workspace;
}

export function remoteRequest<T>(remote: Pick<RemoteDaemon, "port" | "token">, method: string, params: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${remote.port}`);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`${method}: no answer`));
    }, 5_000);
    ws.onopen = () => ws.send(JSON.stringify({ auth: remote.token }));
    ws.onerror = () => reject(new Error(`${method}: could not connect`));
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { event?: string; id?: number; ok?: boolean; result?: T; error?: string };
      if (message.event === "hello") ws.send(JSON.stringify({ id: 1, method, params }));
      if (message.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (message.ok) resolve(message.result as T);
      else reject(new Error(message.error ?? method));
    };
  });
}

/**
 * A TCP proxy to `target` that holds every chunk `ms` in each direction, in
 * order: a tailnet peer's round trip on loopback. `drop` cuts the open
 * sockets, as the daemon going away does; `link(false)` also turns new ones
 * away until `link(true)`.
 */
async function delayProxy(target: number, ms: number): Promise<{ port: number; drop(): void; link(up: boolean): void; server: Server }> {
  const open = new Set<Socket>();
  let linked = true;
  const drop = () => {
    for (const socket of open) socket.destroy();
  };
  const pipe = (from: Socket, to: Socket) => {
    // Two timers for the same moment can go off in any order: each lets through the chunk that has waited longest, so bytes keep theirs.
    const waiting: Buffer[] = [];
    from.on("data", (chunk) => {
      waiting.push(chunk);
      setTimeout(() => {
        const next = waiting.shift()!;
        if (!to.destroyed) to.write(next);
      }, ms);
    });
    from.on("close", () => setTimeout(() => to.destroy(), ms));
    from.on("error", () => to.destroy());
  };
  const serve = (to: number) =>
    createTcpServer((client) => {
      if (!linked) return void client.destroy();
      const upstream = tcpConnect(to, "127.0.0.1");
      open.add(client);
      open.add(upstream);
      client.on("close", () => open.delete(client));
      upstream.on("close", () => open.delete(upstream));
      pipe(client, upstream);
      pipe(upstream, client);
    });
  // A machine's SOCKS5 proxy is on the port after its daemon's, and Crew finds it there on any
  // address it dials (the tunnel forwards both), so the proxy takes two ports in a row as well.
  for (let tries = 0; ; tries += 1) {
    const port = await freePort();
    const server = serve(target);
    const socks = serve(target + 1);
    const bound = await Promise.all(
      [
        [server, port],
        [socks, port + 1],
      ].map(
        ([one, at]) =>
          new Promise<boolean>((resolve) => {
            (one as Server).once("error", () => resolve(false));
            (one as Server).listen(at as number, "127.0.0.1", () => resolve(true));
          }),
      ),
    );
    if (bound.every(Boolean)) {
      server.unref();
      socks.unref();
      return {
        port,
        server,
        drop,
        link: (up) => {
          linked = up;
          if (!up) drop();
        },
      };
    }
    server.close();
    socks.close();
    if (tries >= 20) throw new Error("no two free ports in a row for the delaying proxy");
  }
}

/** A port nothing listens on now, and the one after it (crewd serve's SOCKS proxy) free too, most likely. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Shows a banner about the session and keeps it, for `clickBanner`. */
export async function keepBanner(crew: Crew, session: { id: string; workspaceId: string }): Promise<void> {
  await crew.app.evaluate(({ app, BrowserWindow, Notification }) => {
    Notification.prototype.show = function () {
      (globalThis as unknown as { crewBanner: unknown }).crewBanner = this;
      this.emit("show");
    };
    // The click reveals the window; in a spec it stays hidden.
    BrowserWindow.prototype.show = () => {};
    BrowserWindow.prototype.focus = () => {};
    app.focus = () => {};
  });
  await crew.window.evaluate(
    (note) => (window as unknown as { crewHost: { notify(banner: unknown): unknown } }).crewHost.notify(note),
    { title: "Done", body: "Done", target: { workspaceId: session.workspaceId, sessionId: session.id } },
  );
}

/** Clicks the banner `keepBanner` kept. */
export async function clickBanner(crew: Crew): Promise<void> {
  await crew.app.evaluate(() => {
    (globalThis as unknown as { crewBanner: { emit(event: string): void } }).crewBanner.emit("click");
  });
}
