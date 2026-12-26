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
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { compileElectron } from "./compile-electron.mjs";
import { freePort, linked, root } from "./design-env.mjs";
import { buildRust, watchRust } from "./dev-rust.mjs";

process.chdir(root);
// As scripts/app-window.sh has it.
const CREWD_PORT = 17881;
const home = join(homedir(), ".crew-dev");
const data = join(home, "data");
const bundle = join(home, "window");
const stamp = join(bundle, "stamp");
const port = Number(process.env.CREW_PORT) || (linked ? await freePort() : 1420);

mkdirSync(data, { recursive: true });
const layout = join(data, "layout.json");
if (!existsSync(layout)) writeFileSync(layout, `${JSON.stringify({ workDir: home })}\n`);
// Holds crewd's token.
rmSync(bundle, { recursive: true, force: true });
mkdirSync(join(bundle, "target/debug"), { recursive: true, mode: 0o700 });
copyFileSync("package.json", join(bundle, "package.json"));
copyFileSync("node_modules/electron/checksums.json", join(bundle, "electron-checksums.json"));
writeFileSync(join(bundle, "electron-version"), JSON.parse(readFileSync("node_modules/electron/package.json", "utf8")).version);
writeFileSync(join(bundle, "port"), String(port));

await buildRust();

let quitting = false;
let crewd = startCrewd();
const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js"], { env: { ...process.env, CREW_PORT: String(port) }, stdio: "inherit" });
vite.on("exit", (code) => void quit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void quit(0));

let shell = await compileShell();
let started = await crewdUp();
publish();
console.log(`\napp:host: the page on 127.0.0.1:${port}, crewd on 127.0.0.1:${CREWD_PORT}, data in ${data}\n`);

if (process.env.CREW_RUST_WATCH !== "0")
  watchRust({
    onBuilt: async () => {
      await stop(crewd);
      if (quitting) return;
      crewd = startCrewd();
      started = await crewdUp();
      publish();
    },
  });
watchShell();

/** Tells the windows there is something to copy: Electron's code changed, or crewd started again. */
function publish() {
  appendFileSync(stamp, `${shell} ${started}\n`);
}

/** Compiles what Electron runs and says what it came to, but for the commit it names. */
async function compileShell() {
  const out = join(bundle, "electron-dist");
  await compileElectron({ outdir: out });
  const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  const hash = createHash("sha256");
  for (const file of readdirSync(out).sort()) hash.update(readFileSync(join(out, file), "utf8").replaceAll(sha, ""));
  return hash.digest("hex").slice(0, 16);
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
  while (!(await listening()) && child.exitCode === null && child.signalCode === null) await new Promise((resolve) => setTimeout(resolve, 100));
  const file = join(data, "token");
  const token = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  const info = JSON.stringify({ url: `ws://127.0.0.1:${CREWD_PORT}`, token });
  writeFileSync(join(bundle, "target/debug/crewd"), `#!/bin/sh\necho '${info}'\nexec cat >/dev/null\n`, { mode: 0o700 });
  return Date.now();
}

function listening() {
  return new Promise((resolve) => {
    const socket = connect(CREWD_PORT, "127.0.0.1", () => {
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
  // Both, so the ports are free for the next one.
  await Promise.all([stop(vite), stop(crewd)]);
  process.exit(code);
}
