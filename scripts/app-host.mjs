// The code and the runtime for a native window on another computer:
//
//   npm run app:host                                                → on the machine with the checkout
//   bash <(ssh <host> cat crew/scripts/app-window.sh) <host>        → on the Mac, which needs no checkout
//
// Vite serves the page and this checkout's crewd runs beside it, both on
// loopback, which the window reaches through ssh. What the window itself runs
// is left in ~/.crew-dev/window for it to copy: Electron's code, and where the
// app looks for its own crewd, a script that hands it this one's address
// instead. The app cannot tell, so nothing in electron/ or src/ knows of this.
//
// With --installed, the window's crewd is the one installed on this machine
// (~/.crew), its real workspaces and nothing else: no dev crewd runs, and an
// edit to a crate neither builds nor restarts anything. That one is updated by
// hand, with a script of its own. Nothing here changes it.
//
// With --installed --still, the checkout is not looked at, so a change half made
// does not break the window the person works in: it gets the page and Electron's
// code of the last `npm run app:publish` (scripts/app-publish.mjs), together, and
// the next one only when there is one.
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, watchFile, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { compileElectron, shellOf } from "./compile-electron.mjs";
import { freePort, linked, root } from "./design-env.mjs";
import { buildRust, watchRust } from "./dev-rust.mjs";
import { currentOf } from "./phone/releases.mjs";
import { windowServer } from "./window-server.mjs";

process.chdir(root);
// As scripts/app-window.sh has it.
const CREWD_PORT = 17881;
const useInstalled = process.argv.includes("--installed");
const still = process.argv.includes("--still");
const installedFile = join(homedir(), ".crew/data/daemon.json");
const home = join(homedir(), ".crew-dev");
const data = join(home, "data");
const bundle = join(home, "window");
const stamp = join(bundle, "stamp");
const releases = process.env.CREW_APP_RELEASES || join(home, "app");
const port = Number(process.env.CREW_PORT) || (linked ? await freePort() : 1420);

if (useInstalled && !existsSync(installedFile)) {
  console.error("app:host: there is no Crew running from ~/.crew; start it, or run without --installed");
  process.exit(1);
}
// A dev crewd is built from the code as it is.
if (still && !useInstalled) {
  console.error("app:host: --still goes with --installed");
  process.exit(1);
}
if (still && !currentOf(releases)) {
  console.error(`app:host: there is nothing published in ${releases}; run npm run app:publish`);
  process.exit(1);
}
if (!useInstalled) {
  mkdirSync(data, { recursive: true });
  const layout = join(data, "layout.json");
  if (!existsSync(layout)) writeFileSync(layout, `${JSON.stringify({ workDir: home })}\n`);
}
// Holds crewd's token.
rmSync(bundle, { recursive: true, force: true });
mkdirSync(join(bundle, "target/debug"), { recursive: true, mode: 0o700 });
/** The published one the window has, with --still. */
let taken = null;
/** What the window's Electron code comes to. */
let shell = "";
if (still) take(currentOf(releases));
else {
  copyFileSync("package.json", join(bundle, "package.json"));
  copyFileSync("node_modules/electron/checksums.json", join(bundle, "electron-checksums.json"));
  writeFileSync(join(bundle, "electron-version"), JSON.parse(readFileSync("node_modules/electron/package.json", "utf8")).version);
}
writeFileSync(join(bundle, "port"), String(port));

// Where the window's ssh finds crewd from this machine; its proxy is on the next port.
writeFileSync(join(bundle, "crewd-at"), crewdAt());

if (!useInstalled) await buildRust();

let quitting = false;
let crewd = useInstalled ? null : startCrewd();
const vite = still ? null : spawn(process.execPath, ["node_modules/vite/bin/vite.js"], { env: { ...process.env, CREW_PORT: String(port) }, stdio: "inherit" });
vite?.on("exit", (code) => void quit(code ?? 0));
// The same address as Vite's: what the window keeps in its page is kept by it.
const pages = still ? windowServer(releases) : null;
pages?.on("error", (error) => {
  console.error(`app:host: ${error.message}`);
  void quit(1);
});
pages?.listen(port, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void quit(0));

if (!still) shell = await compileShell();
let started = await crewdUp();
publish();
console.log(`\napp:host: the page on 127.0.0.1:${port}, crewd on ${crewdAt()}, data in ${useInstalled ? join(homedir(), ".crew/data") : data}\n`);

if (useInstalled) watchInstalled();
else if (process.env.CREW_RUST_WATCH !== "0")
  watchRust({
    onBuilt: async () => {
      await stop(crewd);
      if (quitting) return;
      crewd = startCrewd();
      started = await crewdUp();
      publish();
    },
  });
if (still) watchReleases();
else watchShell();

/** What one publish made goes to the window's folder. Its page is served from where it is. */
function take(name) {
  const from = join(releases, name);
  for (const file of ["package.json", "electron-checksums.json", "electron-version"]) copyFileSync(join(from, file), join(bundle, file));
  // Whole before it is in its place: the window may be copying.
  const out = join(bundle, "electron-dist");
  cpSync(join(from, "electron-dist"), `${out}.new`, { recursive: true });
  rmSync(out, { recursive: true, force: true });
  renameSync(`${out}.new`, out);
  shell = readFileSync(join(from, "shell"), "utf8");
  taken = name;
}

/** Another publish, or one gone back to: the window's stand-in is written anew, which reloads it, and new Electron code opens it again. */
function watchReleases() {
  setInterval(async () => {
    const now = currentOf(releases);
    if (!now || now === taken) return;
    try {
      take(now);
      started = await crewdUp();
      publish();
      console.log(`app:host: the window gets ${now}`);
    } catch (error) {
      console.error(`app:host: ${error.message}`);
    }
  }, 500);
}

/** Tells the windows there is something to copy: Electron's code changed, or crewd started again. */
function publish() {
  appendFileSync(stamp, `${shell} ${started}\n`);
}

/** Compiles what Electron runs and says what it came to, but for the commit it names. */
async function compileShell() {
  const out = join(bundle, "electron-dist");
  await compileElectron({ outdir: out });
  return shellOf(out);
}

/** Main shares code with the page, so most edits to src/lib leave it as it was: only a new result is published. */
function watchShell() {
  let timer;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const now = await compileShell();
        if (now === shell) return;
        shell = now;
        publish();
        console.log("app:host: electron changed, the window opens again");
      } catch (error) {
        console.error(`app:host: ${error.message}`);
      }
    }, 500);
  };
  for (const dir of ["electron", "src/lib"]) watch(dir, { recursive: true }, changed);
}

function startCrewd() {
  const child = spawn("target/debug/crewd", ["serve", "--listen", `127.0.0.1:${CREWD_PORT}`, "--data-dir", data], { stdio: ["ignore", "ignore", "inherit"] });
  child.on("error", (error) => console.error(`app:host: ${error.message}`));
  // Left down until the next build: a crewd that cannot start would only fail again.
  child.on("exit", (code, signal) => {
    if (!quitting && signal !== "SIGTERM" && code !== 0) console.error(`app:host: crewd exited ${code ?? signal}; it starts again on the next build`);
  });
  return child;
}

/** Waits for crewd and leaves its stand-in for the window: the line the app reads, then alive until the app closes its stdin. */
async function crewdUp() {
  const child = crewd;
  while (child && !(await listening("127.0.0.1", CREWD_PORT)) && child.exitCode === null && child.signalCode === null) await new Promise((resolve) => setTimeout(resolve, 100));
  writeFileSync(join(bundle, "target/debug/crewd"), `#!/bin/sh\necho '${JSON.stringify(endpoint())}'\nexec cat >/dev/null\n`, { mode: 0o700 });
  return Date.now();
}

/** Where crewd answers, as the app reads it: the Mac's end of the ssh, whichever crewd it is. */
function endpoint() {
  const url = `ws://127.0.0.1:${CREWD_PORT}`;
  if (useInstalled) return { url, token: installed().token };
  const file = join(data, "token");
  return { url, token: existsSync(file) ? readFileSync(file, "utf8").trim() : "" };
}

/** What the installed crewd writes when it starts. */
function installed() {
  return JSON.parse(readFileSync(installedFile, "utf8"));
}

/** `<host>:<port>` of the window's crewd, as this machine dials it. */
function crewdAt() {
  return useInstalled ? new URL(installed().url).host : `127.0.0.1:${CREWD_PORT}`;
}

/** A restart of the installed crewd needs nothing: the page dials again. A new token or address does. */
function watchInstalled() {
  const read = () => `${crewdAt()} ${endpoint().token}`;
  let known = read();
  watchFile(installedFile, { interval: 1000 }, async () => {
    try {
      const now = read();
      if (now === known) return;
      known = now;
      writeFileSync(join(bundle, "crewd-at"), crewdAt());
      started = await crewdUp();
      publish();
    } catch {
      // Gone or half written while crewd starts: the next change says.
    }
  });
}

function listening(host, port) {
  return new Promise((resolve) => {
    const socket = connect(port, host, () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/** SIGTERM, then crewd's own grace for what it runs, with room. */
function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 8000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function quit(code) {
  if (quitting) return;
  quitting = true;
  // Both, so the ports are free for the next one. The installed crewd is not this script's to stop.
  pages?.closeAllConnections();
  pages?.close();
  await Promise.all([...(vite ? [stop(vite)] : []), ...(crewd ? [stop(crewd)] : [])]);
  process.exit(code);
}
