import { execFileSync, spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import electron from "electron";
import { compileElectron } from "./compile-electron.mjs";
import { buildRust, watchRust } from "./dev-rust.mjs";

function git(...args) {
  return path.resolve(execFileSync("git", ["rev-parse", ...args], { encoding: "utf8" }).trim());
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// A linked worktree keeps its data inside itself and takes a free port, so it runs
// beside the main checkout and `git worktree remove` takes its database with it.
const linked = git("--git-dir") !== git("--git-common-dir");
const PORT = Number(process.env.CREW_PORT) || (linked ? await freePort() : 1420);
const env = { ...process.env, CREW_PORT: String(PORT) };
// DevTools on a port of its own, for agents and people to drive the running window:
// the main checkout's is its dev port + 8000 (1420 → 9420), a worktree takes a free one.
env.CREW_CDP_PORT ||= String(linked ? await freePort() : PORT + 8000);
if (linked && !env.CREW_USER_DATA) env.CREW_USER_DATA = path.join(git("--show-toplevel"), ".crew-dev");
// Its worktrees go beside the other dev builds' rather than inside the checkout,
// where every tool that walks it would meet a second copy of the repo.
if (linked && !env.CREW_WORK_DIR)
  env.CREW_WORK_DIR = path.join(os.homedir(), ".crew-dev", "checkouts", path.basename(git("--show-toplevel")));

// Under app:design, `env` is the app's: a home with fake CLIs. The builds and the dev server run with the person's own.
const tools = { ...env, ...JSON.parse(env.CREW_TOOLS_ENV ?? "{}") };

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: tools });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited ${code}`));
    });
  });
}

function canConnect(port, host) {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host }, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitForPort(port, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start <= timeoutMs) {
    if ((await canConnect(port, "127.0.0.1")) || (await canConnect(port, "::1"))) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`vite did not listen on ${port}`);
}

await compileElectron();

const vite = spawn("npm", ["run", "dev"], { stdio: "inherit", env: tools });
vite.on("error", (error) => {
  console.error(error);
  process.exit(1);
});

let app;
const shutdown = (code = 0) => {
  if (!vite.killed) vite.kill("SIGTERM");
  // Electron too, when the signal reached only this script: left up, it holds the single-instance lock.
  if (app?.pid && app.exitCode === null && app.signalCode === null) {
    app.once("exit", () => process.exit(code));
    app.kill("SIGTERM");
  } else process.exit(code);
};

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

try {
  await waitForPort(PORT);
  await buildRust(tools);
  // The menu bar extra; without Xcode's tools the app runs without it.
  if (process.platform === "darwin")
    await run("swift", ["build", "--package-path", "macos/menubar"]).catch((error) => console.warn(`crew: menu bar helper: ${error.message}`));
} catch (error) {
  console.error(error);
  shutdown(1);
}

// A crate edit rebuilds crewd and the CLI; Electron sees the new crewd and
// restarts it. CREW_RUST_WATCH=0 opts out.
if (env.CREW_RUST_WATCH !== "0") watchRust({ env: tools });

if (env.CREW_USER_DATA) console.log(`crew: data in ${env.CREW_USER_DATA}, dev server on ${PORT}`);
console.log(`crew: DevTools on http://127.0.0.1:${env.CREW_CDP_PORT}`);
app = spawn(electron, ["."], { stdio: "inherit", env });
app.on("exit", (code) => shutdown(code ?? 0));
app.on("error", (error) => {
  console.error(error);
  shutdown(1);
});
