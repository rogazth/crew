// Launching the app on a seeded profile, driving it, and measuring it: the part of
// the perf suite every scenario shares. See scripts/perf/run.mjs.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import { _electron } from "playwright-core";
import { probe } from "./probe.mjs";

const run = promisify(execFile);
export const ROOT = new URL("../../", import.meta.url).pathname;
const ELECTRON = createRequire(import.meta.url)("electron");
/** The app's command modifier, as Playwright spells it. */
export const MOD = process.platform === "darwin" ? "Meta" : "Control";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- statistics ----------

/** n, mean, stdev, coefficient of variation, min, p50, p95, max: variance is part of every number. */
export function stats(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return { n: 0 };
  const at = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, v.length - 1));
  const r = (x) => Math.round(x * 10) / 10;
  return { n: v.length, mean: r(mean), sd: r(sd), cv: mean ? r((sd / mean) * 100) : 0, min: r(v[0]), p50: r(at(0.5)), p95: r(at(0.95)), max: r(v[v.length - 1]) };
}

// ---------- the profile ----------

export function loadManifest(profile) {
  return JSON.parse(readFileSync(join(profile, "perf-manifest.json"), "utf8"));
}

/** Everything crewd and the CLIs look for on a machine, inside the profile: nothing of the user's is read. */
function prepareHome(home) {
  const bin = join(home, ".local/bin");
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(home, "bin"), { recursive: true });
  const gitconfig = join(home, ".gitconfig");
  if (!existsSync(gitconfig)) writeFileSync(gitconfig, "[user]\n\tname = Crew Perf\n\temail = perf@crew.invalid\n[init]\n\tdefaultBranch = main\n");
  const node = join(home, "bin/node");
  if (!existsSync(node)) symlinkSync(process.execPath, node);
  const claude = join(bin, "claude");
  const source = readFileSync(join(ROOT, "e2e/bin/claude"), "utf8");
  writeFileSync(claude, source.replace(/^#!.*\n/, `#!${process.execPath}\n`));
  chmodSync(claude, 0o755);
}

// ---------- launching ----------

/**
 * The app on `profile`: the built renderer (mode "prod", dist/) or a Vite dev
 * server (mode "dev", `devPort`), the debug crewd, a fake claude that can stream.
 * The window is shown without taking focus, and Chromium is told not to throttle
 * an occluded or unfocused one, so frames are real whatever else is on screen.
 */
export async function launch({ profile, mode = "prod", devPort, visible = true, throttle = false }) {
  const home = join(profile, "home");
  prepareHome(home);
  const system = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];
  const { CREW_SOCKET: _s, CREW_TOKEN: _t, ...machine } = process.env;
  const env = {
    ...machine,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_STATE_HOME: join(home, ".local/state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    CREW_USER_DATA: profile,
    CREW_DATA_DIR: profile,
    PATH: [join(home, ".local/bin"), join(home, "bin"), ...system].join(":"),
    SHELL: "/bin/bash",
    GIT_CONFIG_NOSYSTEM: "1",
    CREW_SANDBOX: "1",
    // Mutes sound and notifications and hides the window; shown again below.
    CREW_E2E: "1",
    CREW_E2E_OWNER_PID: String(process.pid),
    ...(mode === "dev" ? { CREW_PORT: String(devPort), CREW_RENDERER: "" } : { CREW_RENDERER: "dist" }),
  };
  const app = await _electron.launch({
    executablePath: ELECTRON,
    // `throttle` leaves Chromium to throttle a hidden or occluded window as it does for a user.
    args: [ROOT, ...(process.platform === "linux" ? ["--no-sandbox", "--disable-gpu-sandbox"] : []), ...(throttle ? [] : ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-features=CalculateNativeWinOcclusion"])],
    env,
  });
  const page = await app.firstWindow();
  await page.addInitScript(probe);
  // The init script must be in before the renderer loads: reload once it is registered.
  await page.waitForFunction(() => Boolean(window.crewHost));
  await page.reload();
  await page.locator('nav[aria-label="Workspaces"][data-sidebar-rail]').waitFor({ state: "visible", timeout: 90_000 });
  if (visible) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.showInactive());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");
  await cdp.send("Memory.getDOMCounters").catch(() => {});
  return { app, page, cdp, profile, home, env, mode };
}

export async function quit(ctx) {
  try {
    await ctx.app.evaluate(({ app }) => app.quit());
  } catch {
    // Already gone.
  }
  await Promise.race([ctx.app.close().catch(() => {}), sleep(8000)]);
  // crewd outlives an app that is killed; find by the profile it serves.
  await run("pkill", ["-f", `crewd --data-dir ${ctx.profile}`]).catch(() => {});
}

// ---------- crewd, from here ----------

/** A WebSocket of our own to the crewd the app runs: for starting turns and reading state, like another client. */
export async function connectDaemon(profile) {
  const info = JSON.parse(readFileSync(join(profile, "daemon.json"), "utf8"));
  const socket = new WebSocket(info.url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.send(JSON.stringify({ auth: info.token }));
  let nextId = 1;
  const pending = new Map();
  socket.addEventListener("message", (message) => {
    if (typeof message.data !== "string") return;
    const parsed = JSON.parse(message.data);
    if (parsed.id === undefined || !pending.has(parsed.id)) return;
    const { resolve, reject } = pending.get(parsed.id);
    pending.delete(parsed.id);
    parsed.ok ? resolve(parsed.result) : reject(new Error(parsed.error));
  });
  return {
    rpc(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}

export async function crewdPid(profile) {
  const { stdout } = await run("pgrep", ["-f", `crewd --data-dir ${profile}$`]).catch(() => ({ stdout: "" }));
  const pids = stdout.split("\n").filter(Boolean).map(Number);
  return pids[0] ?? null;
}

/** CPU seconds and RSS of a pid, from ps. */
export async function psOf(pid) {
  if (!pid) return null;
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const ticks = Number(rest[11]) + Number(rest[12]);
      const rssPages = Number(readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1]);
      return { cpuSeconds: ticks / 100, rssMb: Math.round((rssPages * 4096) / 1048576) };
    } catch {
      return null;
    }
  }
  const { stdout } = await run("ps", ["-o", "cputime=,rss=", "-p", String(pid)]).catch(() => ({ stdout: "" }));
  const [time, rss] = stdout.trim().split(/\s+/);
  if (!time) return null;
  const parts = time.split(/[:.]/).map(Number); // [m, s, cs] or [h, m, s]
  const seconds = time.includes(".") ? parts[0] * 60 + parts[1] + parts[2] / 100 : parts[0] * 3600 + parts[1] * 60 + parts[2];
  return { cpuSeconds: seconds, rssMb: Math.round(Number(rss) / 1024) };
}

// ---------- measuring ----------

export async function metrics(cdp) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

/** Differences between two Performance.getMetrics readings: where the main thread's time went, in ms. */
export function metricDelta(a, b) {
  const ms = (k) => Math.round(((b[k] ?? 0) - (a[k] ?? 0)) * 1000 * 10) / 10;
  return { task: ms("TaskDuration"), script: ms("ScriptDuration"), layout: ms("LayoutDuration"), style: ms("RecalcStyleDuration"), layouts: (b.LayoutCount ?? 0) - (a.LayoutCount ?? 0), styles: (b.RecalcStyleCount ?? 0) - (a.RecalcStyleCount ?? 0) };
}

/** Heap, DOM and listener counts after a forced GC: the numbers a leak shows in. */
export async function heap(ctx) {
  await ctx.cdp.send("HeapProfiler.collectGarbage");
  const usage = await ctx.cdp.send("Runtime.getHeapUsage");
  const dom = await ctx.cdp.send("Memory.getDOMCounters");
  const app = await ctx.page.evaluate(() => (window.__crewPerf ? window.__crewPerf.stats() : null)).catch(() => null);
  return { heapMb: Math.round((usage.usedSize / 1048576) * 10) / 10, nodes: dom.nodes, listeners: dom.jsEventListeners, documents: dom.documents, app };
}

export async function reset(ctx) {
  await ctx.page.evaluate(() => window.__perf.reset());
}

export const reactCount = (ctx, on) => ctx.page.evaluate((on) => void (window.__perf.react.on = on), on);

/** Arms a frame-by-frame watch for a selector that must be visible; `seenAt` is the first frame that shows it. */
export function armVisible(ctx, selector) {
  return ctx.page.evaluate((selector) => {
    const P = window.__perf;
    P.seenAt = 0;
    const visible = () => [...document.querySelectorAll(selector)].some((el) => el.checkVisibility());
    const loop = () => {
      if (visible()) P.seenAt = performance.now();
      else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }, selector);
}

/** Waits until nothing long ran, committed, mutated or arrived for `quiet` ms. Returns the time of the last activity. */
export async function settle(ctx, { quiet = 400, max = 20_000 } = {}) {
  const until = Date.now() + max;
  for (;;) {
    const state = await ctx.page.evaluate(() => {
      const P = window.__perf;
      const ends = [P.lastMutation, P.react.lastCommit, ...P.long.map((l) => l.t + l.d), ...P.loaf.map((l) => l.t + l.d)];
      return { now: performance.now(), last: Math.max(0, ...ends), seen: P.seenAt || 0 };
    });
    if (state.now - state.last >= quiet || Date.now() >= until) return state.last;
    await sleep(40);
  }
}

/** What happened in the window since `since` (a page timestamp), up to `end`. */
export function collect(ctx, since, end) {
  return ctx.page.evaluate(
    ([since, end]) => {
      const P = window.__perf;
      const inWin = (t) => t >= since - 1 && t <= end + 1;
      const long = P.long.filter((l) => inWin(l.t));
      const loaf = P.loaf.filter((l) => inWin(l.t));
      // Dropped frames: gaps between frames longer than the display's own interval.
      const frames = [];
      for (let i = 0; i < P.frameCount; i++) if (P.frames[i] >= since && P.frames[i] <= end + 100) frames.push(P.frames[i]);
      const gaps = [];
      for (let i = 1; i < frames.length; i++) gaps.push(frames[i] - frames[i - 1]);
      const all = [];
      for (let i = 1; i < P.frameCount && i < 600; i++) all.push(P.frames[i] - P.frames[i - 1]);
      all.sort((a, b) => a - b);
      const base = Math.min(17, Math.max(8, all[Math.floor(all.length * 0.1)] || 16.7));
      let dropped = 0;
      let worst = 0;
      for (const g of gaps) {
        if (g > base * 1.5) dropped += Math.round(g / base) - 1;
        worst = Math.max(worst, g);
      }
      const scripts = new Map();
      for (const l of loaf) for (const s of l.scripts) scripts.set(`${s.who} ${s.src}`, (scripts.get(`${s.who} ${s.src}`) ?? 0) + s.d);
      const events = P.events.filter((e) => e.t >= since - 1 && e.t <= end + 1);
      const R = P.react;
      return {
        inputToSettled: Math.round(end - since),
        seen: P.seenAt ? Math.round(P.seenAt - since) : null,
        event: events.reduce((m, e) => Math.max(m, e.d), 0),
        longTasks: long.length,
        longTaskMs: Math.round(long.reduce((s, l) => s + l.d, 0)),
        longestTask: Math.round(long.reduce((m, l) => Math.max(m, l.d), 0)),
        loafBlockMs: Math.round(loaf.reduce((s, l) => s + l.block, 0)),
        loafStyleLayoutMs: Math.round(loaf.reduce((s, l) => s + l.style, 0)),
        loafScripts: [...scripts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
        keys: P.keys.slice(),
        timers: [...P.timers.sites.entries()].filter(([, v]) => v.fired > 0).map(([k, v]) => ({ site: k, fired: v.fired })).sort((a, b) => b.fired - a.fired).slice(0, 15),
        frames: frames.length,
        dropped,
        worstFrame: Math.round(worst),
        frameBase: Math.round(base * 10) / 10,
        commits: R.commits.filter(inWin).length,
        rendered: R.rendered,
        mounted: R.mounted,
        commitWalkMs: Math.round(R.walkMs),
        mutations: P.mutations,
        ws: { out: P.ws.out, outBytes: P.ws.outBytes, inResp: P.ws.inResp, inEvt: P.ws.inEvt, inBin: P.ws.inBin, inBytes: P.ws.inBytes, methods: P.ws.methods, events: P.ws.events, biggest: P.ws.biggest },
        components: [...R.byName.entries()].map(([name, row]) => ({ name, ...row, self: Math.round(row.self * 10) / 10 })),
      };
    },
    [since, end],
  );
}

/**
 * One interaction, measured: resets the probe, runs `action`, waits for quiet,
 * and reports the window from the input event to the last activity, plus the
 * main thread's time split (script, layout, style) and the daemon's CPU.
 */
export async function measure(ctx, action, { show, quiet = 400, react = false, max = 20_000 } = {}) {
  await reset(ctx);
  await reactCount(ctx, react);
  if (show) await armVisible(ctx, show);
  const before = await metrics(ctx.cdp);
  const pid = ctx.crewd ?? (await crewdPid(ctx.profile));
  const ps0 = await psOf(pid);
  const t0 = await ctx.page.evaluate(() => performance.now());
  await action();
  const lastInput = await ctx.page.evaluate(() => window.__perf.lastInput);
  const since = lastInput > t0 - 5 ? lastInput : t0;
  const end = await settle(ctx, { quiet, max });
  const after = await metrics(ctx.cdp);
  const ps1 = await psOf(pid);
  await reactCount(ctx, false);
  const result = await collect(ctx, since, Math.max(end, since));
  result.main = metricDelta(before, after);
  result.crewdCpuMs = ps0 && ps1 ? Math.round((ps1.cpuSeconds - ps0.cpuSeconds) * 1000) : null;
  return result;
}

/** Runs `fn` under the V8 sampling profiler and saves the .cpuprofile; resolves to [value, summary]. */
export async function profiled(ctx, file, fn) {
  await ctx.cdp.send("Profiler.enable");
  await ctx.cdp.send("Profiler.setSamplingInterval", { interval: 250 });
  await ctx.cdp.send("Profiler.start");
  let value;
  let profile;
  try {
    value = await fn();
  } finally {
    ({ profile } = await ctx.cdp.send("Profiler.stop"));
  }
  if (file) writeFileSync(file, JSON.stringify(profile));
  return [value, summarizeProfile(profile)];
}

/** Self time by function and by file, in ms, from a .cpuprofile. */
export function summarizeProfile(profile) {
  const byNode = new Map(profile.nodes.map((n) => [n.id, n]));
  const fn = new Map();
  const file = new Map();
  let total = 0;
  let idle = 0;
  profile.samples.forEach((id, i) => {
    const node = byNode.get(id);
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    if (!node) return;
    const { functionName, url, lineNumber } = node.callFrame;
    if (functionName === "(idle)") {
      idle += dt;
      return;
    }
    total += dt;
    if (functionName === "(program)" || functionName === "(garbage collector)" || !url) {
      const key = functionName || "(native)";
      fn.set(key, (fn.get(key) ?? 0) + dt);
      file.set(key, (file.get(key) ?? 0) + dt);
      return;
    }
    const where = url.split("/").pop();
    const key = `${functionName || "(anonymous)"} ${where}:${lineNumber + 1}`;
    fn.set(key, (fn.get(key) ?? 0) + dt);
    file.set(where.replace(/-[A-Za-z0-9_]{6,}\./, "."), (file.get(where.replace(/-[A-Za-z0-9_]{6,}\./, ".")) ?? 0) + dt);
  });
  const top = (map, n) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, ms]) => [k, Math.round(ms)]);
  return { busyMs: Math.round(total), idleMs: Math.round(idle), topFunctions: top(fn, 25), topFiles: top(file, 15) };
}

// ---------- the UI ----------

export const RAIL = 'nav[aria-label="Workspaces"][data-sidebar-rail]';
export const railMark = (ctx, name) => ctx.page.locator(`${RAIL} button[data-nav][aria-label="${name}"]`);
export const composer = (ctx) => ctx.page.locator("form[data-composer] .cm-content:visible");
export const sessionRow = (ctx, id) => ctx.page.locator(`[data-sidebar-panel] button[data-session="${id}"]`);
export const sessionTab = (ctx, id) => ctx.page.locator(`[data-tab-strip] [role="tab"][data-tab-id*="${id}"]`);

/** Reloads the window and waits for the rail, as ⌘⇧R does. */
export async function reload(ctx) {
  await ctx.page.reload();
  await ctx.page.locator(RAIL).waitFor({ state: "visible", timeout: 90_000 });
}

export function copyFile(a, b) {
  copyFileSync(a, b);
}
