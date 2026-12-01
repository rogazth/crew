// The perf suite: realistic daily-use scenarios on a heavy, isolated profile.
//
//   npm run perf                          → seeds the "real" profile if absent, builds what is missing, runs the quick suite
//   npm run perf -- --only switch,idle    → some scenarios
//   npm run perf -- --profile /path/to/profile-copy --only switchload   → one scenario on a profile of your own (CREW_PERF_PROFILE too)
//   npm run perf -- --tier stress         → the 2.5x profile
//   npm run perf -- --mode dev            → the Vite dev server (StrictMode, unminified) instead of the production build
//   npm run perf -- --crewd release       → crewd built with --release (cargo build --release -p crewd) in place of the debug one
//   npm run perf -- --native-throttling   → leave Chromium's background throttling on (hidden-window scenarios)
//   npm run perf -- --reseed --rebuild
//   npm run perf -- --minutes 15          → length of the long-run scenario
//
// Results: .perf/raw/<tag>-<scenario>.json (+ .cpuprofile files). Nothing here touches
// the user's data: the app runs on .perf/profile-<tier>, with a HOME of its own and
// a fake claude, so no provider, account or repository of the user's is reached.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connectDaemon, launch, loadManifest, quit, ROOT, sleep } from "./lib.mjs";
import * as S from "./scenarios.mjs";

// ---------- one run at a time, headless on Linux ----------
// Every run takes a machine-wide lock (CREW_PERF_LOCK, default: .perf/run.lock of the perf-workspace-switch worktree), so parallel fixers never measure at the same time; on Linux with no display it runs under xvfb.
// The runner re-executes itself once: `CREW_PERF_WRAPPED=1` marks the inner run.
if (process.env.CREW_PERF_WRAPPED !== "1") {
  const lock = process.env.CREW_PERF_LOCK || "/home/agent/.crew/worktrees/crew/perf-workspace-switch/.perf/run.lock";
  mkdirSync(join(lock, ".."), { recursive: true });
  const inner = [process.execPath, new URL(import.meta.url).pathname, ...process.argv.slice(2)];
  const headless = process.platform === "linux" && !process.env.DISPLAY ? ["xvfb-run", "-a", "-s", "-screen 0 1920x1080x24"] : [];
  const wrapped = ["flock", lock, ...headless, ...inner];
  if (process.platform === "darwin") wrapped.splice(0, 2); // no flock on macOS: runs unlocked
  console.log(`perf: waiting for ${lock}`);
  const { spawnSync } = await import("node:child_process");
  const done = spawnSync(wrapped[0], wrapped.slice(1), { stdio: "inherit", env: { ...process.env, CREW_PERF_WRAPPED: "1" } });
  process.exit(done.status ?? 1);
}


const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.split("=")[1];
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith("--") ? argv[at + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const tier = flag("tier", "real");
const mode = flag("mode", "prod");
const crewdKind = flag("crewd", "debug");
const only = flag("only", "switch,idle").split(",");
// A profile to run on: `--profile <dir>` or CREW_PERF_PROFILE, e.g. a `cp -R` of .perf/profile-real made in another worktree.
const customProfile = flag("profile", process.env.CREW_PERF_PROFILE);
const profile = customProfile || join(ROOT, ".perf", `profile-${tier}`);
const raw = join(ROOT, ".perf", "raw");
const tag = flag("tag", `${customProfile ? "custom" : tier}-${mode}${crewdKind === "release" ? "-rel" : ""}`);
mkdirSync(raw, { recursive: true });

const opts = {
  cycles: Number(flag("cycles", 20)),
  coldRuns: Number(flag("cold-runs", 5)),
  idleRuns: Number(flag("idle-runs", 3)),
  idleSeconds: Number(flag("idle-seconds", 30)),
  minutes: Number(flag("minutes", 15)),
  streamSeconds: Number(flag("stream-seconds", 30)),
  runs: Number(flag("runs", 3)),
  suspendSeconds: Number(flag("suspend-seconds", 30)),
  stormSessions: Number(flag("storm", 40)),
  hiddenSizes: flag("hidden-sizes", "5,20,50").split(",").map(Number),
};

// ---------- what the suite needs, built once ----------

const sh = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
if (!existsSync(join(ROOT, "node_modules"))) sh("npm", ["ci"]);
// CREW_PERF_CREWD: a crewd built elsewhere (the worktree that holds the suite), linked in place of building one here.
if (process.env.CREW_PERF_CREWD && !existsSync(join(ROOT, "target/debug/crewd"))) {
  mkdirSync(join(ROOT, "target/debug"), { recursive: true });
  symlinkSync(process.env.CREW_PERF_CREWD, join(ROOT, "target/debug/crewd"));
}
if (!existsSync(join(ROOT, "target/debug/crewd"))) sh("cargo", ["build", "-p", "crewd"]);
if (!existsSync(join(ROOT, "node_modules/electron/dist")) || !existsSync(join(ROOT, "node_modules/electron/path.txt"))) sh(process.execPath, ["node_modules/electron/install.js"]);
if (!existsSync(join(ROOT, "electron-dist/main.cjs"))) {
  const { compileElectron } = await import("../compile-electron.mjs");
  await compileElectron();
}
// The production renderer with React's profiling build and component names (see vite.perf.config.ts).
if (mode === "prod" && (has("rebuild") || !existsSync(join(ROOT, "dist/index.html")))) {
  sh("npx", ["vite", "build", "--config", "scripts/perf/vite.perf.config.ts", "--logLevel", "error"], { VITE_CREW_PERF: "1" });
}
if (has("reseed") || !existsSync(join(profile, "perf-manifest.json"))) {
  sh(process.execPath, ["scripts/seed-heavy.mjs"], { CREW_SEED_SCALE: tier, CREW_USER_DATA: profile });
}

let swapped = false;
function swapCrewd() {
  if (crewdKind !== "release") return;
  const release = join(ROOT, "target/release/crewd");
  if (!existsSync(release)) sh("cargo", ["build", "--release", "-p", "crewd"]);
  const debug = join(ROOT, "target/debug/crewd");
  renameSync(debug, `${debug}.perf-bak`);
  copyFileSync(release, debug);
  swapped = true;
}
function restoreCrewd() {
  if (!swapped) return;
  const debug = join(ROOT, "target/debug/crewd");
  rmSync(debug, { force: true });
  renameSync(`${debug}.perf-bak`, debug);
  swapped = false;
}

// ---------- environment ----------

function environment() {
  const out = (c, a) => {
    try {
      return execFileSync(c, a, { encoding: "utf8" }).trim();
    } catch {
      return "";
    }
  };
  return {
    tag,
    tier,
    mode,
    crewd: crewdKind,
    date: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    machine: process.platform === "linux" ? out("sh", ["-c", "grep -m1 'model name' /proc/cpuinfo | cut -d: -f2"]) : out("sysctl", ["-n", "machdep.cpu.brand_string"]),
    cores: process.platform === "linux" ? out("nproc", []) : out("sysctl", ["-n", "hw.ncpu"]),
    memGb: process.platform === "linux" ? Math.round(Number(out("sh", ["-c", "awk '/MemTotal/ {print $2}' /proc/meminfo"])) / 2 ** 20) : Math.round(Number(out("sysctl", ["-n", "hw.memsize"])) / 2 ** 30),
    os: process.platform === "linux" ? out("uname", ["-sr"]) : out("sw_vers", ["-productVersion"]),
    electron: out("node", ["-p", "require('electron/package.json').version"]),
    commit: out("git", ["rev-parse", "--short", "HEAD"]),
    opts,
  };
}

// ---------- running ----------

const SCENARIOS = {
  switch: S.switchScenario,
  switchload: S.switchLoadScenario,
  idle: S.idleScenario,
  idlews: S.idleWorkspaceScenario,
  stream: S.streamScenario,
  working: S.workingScenario,
  scroll: S.scrollScenario,
  typing: S.typingScenario,
  tabs: S.tabsScenario,
  hidden: S.hiddenScenario,
  burst: S.burstScenario,
  burstagents: S.burstAgentsScenario,
  lifecycle: S.lifecycleScenario,
  huge: S.hugeScenario,
  storm: S.stormScenario,
  longrun: S.longrunScenario,
};

let devServer = null;
async function startDev() {
  const port = 1500 + Math.floor(Math.random() * 400);
  devServer = spawn("npx", ["vite", "--port", String(port), "--strictPort"], { cwd: ROOT, stdio: "ignore", env: { ...process.env, VITE_CREW_PERF: "1", CREW_KEEP_NAMES: "1" } });
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return port;
    } catch {
      // Not up yet.
    }
    if (Date.now() > until) throw new Error("vite did not come up");
    await sleep(300);
  }
}

const results = { environment: environment() };
let failed = false;
swapCrewd();
process.on("exit", restoreCrewd);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));
try {
  const manifest = loadManifest(profile);
  if (mode === "dev") opts.devPort = await startDev();
  for (const name of only) {
    const fn = SCENARIOS[name];
    if (!fn) {
      console.error(`perf: no scenario ${name}`);
      continue;
    }
    // The database as seeded: an earlier run streamed turns into it.
    if (existsSync(join(profile, "crew.sqlite3.pristine"))) {
      for (const ext of ["", "-wal", "-shm"]) rmSync(join(profile, `crew.sqlite3${ext}`), { force: true });
      copyFileSync(join(profile, "crew.sqlite3.pristine"), join(profile, "crew.sqlite3"));
    }
    // Each scenario starts a fresh app on the profile (the daemon, the window and the stores are cold).
    const t0 = Date.now();
    console.log(`perf: ${name} (${tag})`);
    const ctx = await launch({ profile, mode, devPort: opts.devPort, throttle: has("native-throttling") });
    ctx.url0 = ctx.page.url();
    ctx.manifest = manifest;
    ctx.opts = opts;
    ctx.raw = raw;
    ctx.tag = tag;
    ctx.profile = profile;
    ctx.d = await connectDaemon(profile);
    // Every scenario starts on crew, whatever the last one left active.
    await ctx.d.rpc("active_workspace_set", { id: manifest.heavy[0].id });
    await ctx.page.goto("about:blank");
    await sleep(500);
    await ctx.d.rpc("active_workspace_set", { id: manifest.heavy[0].id });
    // The strips as seeded, whatever an earlier scenario opened: the window saves its own as it unloads, hence the blank page above.
    for (const w of manifest.heavy) {
      await ctx.d.rpc("state_set", {
        key: `tabs:${w.id}`,
        value: JSON.stringify({ tabs: w.openTabs.map((id) => ({ id: `session:${id}`, kind: "session", sessionId: id })), activeId: `session:${w.openTabs[0]}` }),
      });
    }
    await ctx.page.goto(ctx.url0);
    ctx.crewd = await (await import("./lib.mjs")).crewdPid(profile);
    try {
      results[name] = await fn(ctx);
      results[name].seconds = Math.round((Date.now() - t0) / 1000);
    } catch (error) {
      failed = true;
      results[name] = { error: String(error?.stack ?? error) };
      console.error(`perf: ${name} failed: ${error?.message ?? error}`);
    } finally {
      ctx.d.close();
      await quit(ctx);
    }
    writeFileSync(join(raw, `${tag}-${name}.json`), JSON.stringify({ environment: results.environment, [name]: results[name] }, null, 1));
  }
} finally {
  devServer?.kill("SIGTERM");
  restoreCrewd();
}
writeFileSync(join(raw, `${tag}-all.json`), JSON.stringify(results, null, 1));
console.log(`perf: results in ${raw}/${tag}-*.json`);
process.exit(failed ? 1 : 0);
