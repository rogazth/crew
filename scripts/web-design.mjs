// The window in a plain browser, against this checkout's own crewd on the
// seeded design profile: the same daemon and data `npm run app:design` runs,
// without Electron. For a machine with no screen (a devbox), and for agents,
// who open the same URL in their own browser.
//
//   npm run web:design                              → seeds on first run, then serves the window
//   npm run web:design -- --reseed                  → wipes the profile and seeds it again
//   npm run web:design -- --missing=grok,opencode   → those CLIs read as not installed
//   npm run web:design -- --no-tailnet              → loopback only
//
// The main checkout serves on 1421; a linked worktree takes a free port and a
// profile of its own, so several run at once. Where it serves is printed and
// kept in <profile>/web.json while it runs.
//
// With Tailscale up, the same port also listens on this machine's tailnet
// address, so another machine on the tailnet opens it directly. crewd itself
// stays on loopback; the dev server carries its socket (dev/daemon.ts).
//
// What only Electron main does is absent here: the user's browser tabs, files
// as pages, native notifications, updates, and remote machines.
import { execFileSync, spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { data, designEnv, freePort, linked, prepare, root, startMachines, startRuns, toplevel } from "./design-env.mjs";

const argv = process.argv.slice(2);
const env = await designEnv(argv);
const port = Number(env.CREW_PORT) || (linked ? await freePort() : 1421);
env.CREW_PORT = String(port);
env.CREW_WEB_DAEMON = data;
// As scripts/app.mjs: a worktree's sessions work beside the other dev builds', not inside the checkout.
if (linked) env.CREW_WORK_DIR ||= join(homedir(), ".crew-dev", "checkouts", basename(toplevel));
const tailnet = argv.includes("--no-tailnet") ? null : tailnetSelf();
if (tailnet) env.CREW_WEB_HOSTS = tailnet.names.join(",");

prepare(argv, env);
const machines = startMachines(env);

const launchedAt = Date.now();
const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js")], { cwd: root, env, stdio: "inherit" });
let forward = null;
const webFile = join(data, "web.json");

function quit(code) {
  forward?.close();
  rmSync(webFile, { force: true });
  for (const machine of machines) machine.kill("SIGTERM");
  process.exit(code ?? 0);
}
vite.on("exit", quit);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => vite.kill(signal));

await listening(port);
const urls = { local: `http://127.0.0.1:${port}/` };
if (tailnet) {
  forward = await forwardTailnet(tailnet.ip, port).catch((error) => {
    console.warn(`web:design: not on the tailnet: ${error.message ?? error}`);
    return null;
  });
  if (forward) urls.tailnet = `http://${tailnet.names[0] ?? tailnet.ip}:${port}/`;
}
writeFileSync(webFile, `${JSON.stringify({ ...urls, port, pid: process.pid, checkout: toplevel }, null, 2)}\n`);
console.log(`\nweb:design (${basename(toplevel)}):\n${Object.entries(urls).map(([k, v]) => `  ${k.padEnd(8)} ${v}`).join("\n")}\n`);

startRuns(launchedAt, "web:design").catch((error) => console.warn(`web:design: the seeded processes did not start: ${error.message ?? error}`));

/** This machine's tailnet IPv4 and the names it goes by there, or null without Tailscale. */
function tailnetSelf() {
  try {
    const ip = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n")[0];
    if (!ip) return null;
    const status = JSON.parse(execFileSync("tailscale", ["status", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    const full = String(status.Self?.DNSName ?? "").replace(/\.$/, "");
    const names = full ? [full, full.split(".")[0]] : [];
    return { ip, names };
  } catch {
    return null;
  }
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

/** The dev server's port on the tailnet address too, byte for byte, sockets and all. */
function forwardTailnet(ip, at) {
  return new Promise((resolve, reject) => {
    const server = createServer((client) => {
      const upstream = connect(at, "127.0.0.1");
      client.pipe(upstream).pipe(client);
      client.on("error", () => upstream.destroy());
      upstream.on("error", () => client.destroy());
    });
    server.once("error", reject);
    server.listen(at, ip, () => resolve(server));
  });
}
