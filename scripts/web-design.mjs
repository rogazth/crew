// The window in a plain browser, against this checkout's own crewd on the
// seeded design profile: the same daemon and data `npm run app:design` runs,
// without Electron. For a machine with no screen (a devbox), and for agents,
// who open the same URL in their own browser.
//
//   npm run web:design                              → seeds on first run, then serves the window
//   npm run web:design -- --reseed                  → wipes the profile and seeds it again
//   npm run web:design -- --missing=grok,opencode   → those CLIs read as not installed
//
// Its agents are the fakes of e2e/bin, in a home of their own: nothing is run
// on anyone's account. CREW_REAL_PROVIDERS=1 uses the real CLIs.
//
// The main checkout serves on 1421; a linked worktree on a port of its own,
// worked out from its path so the URL survives a restart, and a profile of its
// own, so several run at once. Where it serves is printed and kept in
// <profile>/web.json while it runs.
//
// It serves on loopback only, and is opened as localhost: the window needs a
// secure context (crypto.randomUUID, the clipboard), which plain HTTP on any
// other host is not. From another machine, open it in Crew's browser in a
// workspace on this machine, whose localhost is this one's, or through
// `ssh -L <port>:localhost:<port>`. crewd itself stays on loopback too; the
// dev server carries its socket (dev/daemon.ts).
//
// What only Electron main does is absent here: the user's browser tabs, files
// as pages, native notifications, updates, and remote machines.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { data, designEnv, freePort, linked, prepare, root, startMachines, startRuns, toplevel } from "./design-env.mjs";

const argv = process.argv.slice(2);
const env = await designEnv(argv);
const port = Number(env.CREW_PORT) || (linked ? await worktreePort(toplevel) : 1421);
env.CREW_PORT = String(port);
env.CREW_WEB_DAEMON = data;
// As scripts/app.mjs: a worktree's sessions work beside the other dev builds', not inside the checkout.
if (linked) env.CREW_WORK_DIR ||= join(homedir(), ".crew-dev", "checkouts", basename(toplevel));

prepare(argv, env);
const machines = startMachines(env);

const launchedAt = Date.now();
const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js")], { cwd: root, env, stdio: "inherit" });
const webFile = join(data, "web.json");

function quit(code) {
  rmSync(webFile, { force: true });
  for (const machine of machines) machine.kill("SIGTERM");
  process.exit(code ?? 0);
}
vite.on("exit", quit);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => vite.kill(signal));

await listening(port);
const url = `http://localhost:${port}/`;
writeFileSync(webFile, `${JSON.stringify({ url, port, pid: process.pid, checkout: toplevel }, null, 2)}\n`);
console.log(`\nweb:design (${basename(toplevel)}): ${url}\n`);

startRuns(launchedAt, "web:design").catch((error) => console.warn(`web:design: the seeded processes did not start: ${error.message ?? error}`));

/** The same port for a worktree every run, out of the way of the usual dev ports; a free one when it is taken. */
async function worktreePort(path) {
  const wanted = 20_000 + (createHash("sha256").update(path).digest().readUInt32BE(0) % 10_000);
  if (await free(wanted)) return wanted;
  const instead = await freePort();
  console.warn(`web:design: ${wanted} is taken, serving on ${instead} instead`);
  return instead;
}

function free(at) {
  return new Promise((resolve) => {
    const server = createServer().once("error", () => resolve(false));
    server.listen(at, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

function listening(at) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 120_000;
    const attempt = () => {
      const socket = connect(at, "127.0.0.1", () => {
        socket.end();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`the dev server never listened on ${at}`));
        else setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}
