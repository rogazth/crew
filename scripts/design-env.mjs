// The seeded design profile, shared by `npm run app:design` (the Electron app)
// and `npm run web:design` (the same window in a browser): where it lives, the
// ports it takes, the seed, and what the seed cannot leave running
// (seed-live.json): devbox, a second crewd served the way a remote machine's
// is, and the crew workspace's process runs.
//
// A linked worktree keeps a profile of its own inside itself and takes free
// ports, so each checkout runs its own crewd on its own data beside the others.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const root = new URL("..", import.meta.url).pathname;
const git = (...args) => resolve(root, execFileSync("git", ["rev-parse", ...args], { cwd: root, encoding: "utf8" }).trim());
export const linked = git("--git-dir") !== git("--git-common-dir");
export const toplevel = git("--show-toplevel");

const sharedData = process.platform === "darwin" ? join(homedir(), "Library/Application Support/Crew Design") : join(homedir(), ".crew-design");
export const data = process.env.CREW_USER_DATA || (linked ? join(toplevel, ".crew-dev-design") : sharedData);

// Providers by id, as Settings names them; the daemon checks binaries.
const BINARIES = { claude: "claude", codex: "codex", opencode: "opencode", grok: "grok" };

/** The environment the profile's crewd and the seed run with, from the command line's flags. */
export async function designEnv(argv) {
  const env = { ...process.env, CREW_USER_DATA: data, CREW_KEEP_STATUS: "1" };
  // The seed's devbox takes 1431 in the main checkout, a free port in a worktree;
  // seed-live.json keeps whichever it took for the runs after.
  if (linked) env.CREW_DEVBOX_PORT ||= String(await freePort());
  const missing = argv.find((arg) => arg.startsWith("--missing="))?.slice("--missing=".length);
  if (missing) env.CREW_MISSING_PROVIDERS = missing.split(",").map((id) => BINARIES[id.trim()] ?? id.trim()).join(",");
  return env;
}

/** Builds this checkout's crewd, and seeds the profile on its first run or with --reseed. */
export function prepare(argv, env) {
  execFileSync("cargo", ["build", "-p", "crewd"], { cwd: root, stdio: "inherit" });
  if (argv.includes("--reseed") || !existsSync(join(data, "crew.sqlite3"))) {
    execFileSync(process.execPath, [join(root, "scripts/seed.mjs")], { cwd: root, env, stdio: "inherit" });
  }
}

function live() {
  const file = join(data, "seed-live.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { machines: [], processes: [] };
}

/** The seeded remote machines' crewds; the caller kills them on its way out. */
export function startMachines(env) {
  return live().machines.map(({ dir, listen }) =>
    spawn(join(root, "target/debug/crewd"), ["serve", `--listen=${listen}`, `--data-dir=${dir}`], { env, stdio: ["ignore", "ignore", "inherit"] }),
  );
}

export function freePort() {
  return new Promise((done, fail) => {
    const server = createServer().once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/** The daemon.json of a crewd that started after `since`, once there is one. */
export async function daemonFile(since, timeoutMs = 90_000) {
  const file = join(data, "daemon.json");
  const deadline = Date.now() + timeoutMs;
  while (!(existsSync(file) && statSync(file).mtimeMs >= since)) {
    if (Date.now() > deadline) throw new Error("crewd did not come up");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Starts the seeded process runs once the profile's crewd is up, and stops the ones meant to read as stopped. */
export async function startRuns(since, label) {
  const { processes } = live();
  if (processes.length === 0) return;
  const { url, token } = await daemonFile(since);
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.send(JSON.stringify({ auth: token }));
  let nextId = 1;
  const pending = new Map();
  socket.addEventListener("message", (message) => {
    const parsed = JSON.parse(message.data);
    const call = pending.get(parsed.id);
    if (!call) return;
    pending.delete(parsed.id);
    parsed.ok ? call.resolve(parsed.result) : call.reject(new Error(parsed.error));
  });
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const stops = processes.map(async ({ workspaceId, id, name, stopAfterMs }) => {
    try {
      await rpc("process_start", { workspaceId, id });
      if (stopAfterMs) {
        await new Promise((resolve) => setTimeout(resolve, stopAfterMs));
        await rpc("process_stop", { workspaceId, id });
      }
    } catch (error) {
      // Already running from before, or deleted since: the profile is the designer's to change.
      console.warn(`${label}: ${name}: ${error.message ?? error}`);
    }
  });
  await Promise.all(stops);
  socket.close();
}
