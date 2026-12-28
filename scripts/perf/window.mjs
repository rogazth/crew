// How the whole window performs, in production builds of it, on made-up machines (fakeCrewd.mjs): 20 workspaces, 60 bots, 500 sessions, 12 tabs
// on both sides, 3 answers being written at once and a service printing. No daemon, no profile, and nothing of the user's.
//
// What counts for a time is the median of the runs, with the worst beside it; a count is the worst of them. A task is told in processor time, without
// what it waited for a processor, but that too grows on a busy machine, and halves or doubles with the clock of its processors: compare two builds in
// turns, not two days. With more than half of the machine's processors in use a time that misses its target says BUSY: it was not measured, and is
// not a pass.
//
//   node scripts/perf/window.mjs                     → builds, measures, and exits with 1 if a target is missed, 2 if some could not be told (a minute and a half)
//   node scripts/perf/window.mjs --only=load,idle    → some of: load, idle, live, bursts, draws, life
//   node scripts/perf/window.mjs --json=<file>       → keeps the numbers
//   node scripts/perf/window.mjs --built=<dir>       → measures the builds that are there (plain/ and names/), or leaves them there
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { launch } from "../../dev/prototype/crew/tools/browser.mjs";
import { bareChrome } from "./bareChrome.mjs";
import { machines, sockets } from "./fakeCrewd.mjs";
import { whoDraws, windowProbe } from "./windowProbe.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const flag = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = flag("only")?.split(",");
const wants = (part) => !only || only.includes(part);

/** An odd number, so the median is one of them. */
const RUNS = 3;
/** A crewd on another computer: what a call and its answer take to go and come back. */
const AWAY_MS = 100;
/** What each number may be at most. A frame has 16.7 ms: a task under it takes none away, and a frame of 33 is one that was lost. */
const TARGETS = {
  "first load: JS to read a chat (KB gzip)": 350,
  "first load: CSS (KB gzip)": 20,
  "first load: sidebar on screen (ms)": 250,
  "first load: chat readable (ms)": 400,
  "first load: chat readable, crewd away (ms)": 900,
  "first load: long tasks (ms)": 100,
  "first load: calls until it rests": 100,
  "nothing on: window's thread (ms a second)": 2,
  "nothing on: frames asked for": 0,
  "nothing on: timers fired a second": 1,
  "3 at work: window's thread (ms a second)": 20,
  "3 bots at work: window's thread (ms a second)": 30,
  "hidden, 3 at work: window's thread (ms a second)": 15,
  "typing: key to letter, worst (ms)": 16,
  "typing: longest task (ms)": 16,
  "a tab for the first time: press to screen (ms)": 100,
  "a tab again: press to screen (ms)": 50,
  "palette: press to screen (ms)": 50,
  "palette: key to letter, worst (ms)": 32,
  "dragging a bot: worst frame (ms)": 34,
  "dragging a bot: longest task (ms)": 16,
  "dragging a tab: worst frame (ms)": 34,
  "dragging a tab: longest task (ms)": 16,
  "resizing the sidebar: worst frame (ms)": 34,
  "resizing the sidebar: longest task (ms)": 16,
  "scrolling a chat: worst frame (ms)": 34,
  "scrolling a chat: longest task (ms)": 16,
  "500 changes in a second: longest task (ms)": 16,
  "500 changes in a second: worst frame (ms)": 34,
  "crewd back: longest task (ms)": 50,
  "crewd back: calls": 60,
  "the other machine back: longest task (ms)": 32,
  "typing: drawn by a key": 1,
  "30 cycles: heap grown (MB)": 5,
  "30 cycles: nodes grown": 500,
  "30 cycles: listeners grown": 20,
  "30 cycles: watched elements grown": 5,
  "localStorage (KB)": 100,
};

const shown = (value) => String(Math.round(value * 10) / 10);
const round = (value) => Math.round(value * 10) / 10;
const errors = [];
const said = new Map();
const notes = [];
const busy = new Map();
function say(name, value, inUse = 0) {
  said.set(name, [...(said.get(name) ?? []), value]);
  busy.set(name, Math.max(busy.get(name) ?? 0, inUse));
}

/** Starts a clock of how much of the machine's processors is in use, by anyone. Asked, it says how much since. */
function machine() {
  const read = () => cpus().reduce(([all, idle], { times }) => [all + Object.values(times).reduce((sum, time) => sum + time, 0), idle + times.idle], [0, 0]);
  const from = read();
  return () => {
    const to = read();
    return 1 - (to[1] - from[1]) / Math.max(1, to[0] - from[0]);
  };
}

// ---------- the builds, and what serves them ----------

const dist = flag("built") ?? mkdtempSync(join(tmpdir(), "crew-window-"));
const NAMES = "scripts/perf/vite.names.config.ts";
const build = (to, ...more) =>
  existsSync(join(dist, to))
    ? null
    : promisify(execFile)(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--outDir", join(dist, to), "--emptyOutDir", "--logLevel", "error", ...more], { cwd: ROOT });
await Promise.all([build("plain"), build("names", "--config", NAMES)]);

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const server = createServer((request, response) => {
  const path = new URL(request.url, "http://here").pathname;
  const file = join(dist, path.endsWith("/") ? `${path}index.html` : path);
  // It has no icon of its own to give.
  if (path === "/favicon.ico") return response.writeHead(204).end();
  if (path === "/blank") return response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
  if (!existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
const address = `http://localhost:${server.address().port}`;

// ---------- the window ----------

const tab = (id) => ({ key: `session:${id}`, kind: "session", sessionId: id });
const place = (name) => ({ key: `place:${name}`, kind: "place", place: name });
const STREAMING = ["s1", "bot1", "s20"];
const MIDDLE = [tab("s1"), tab("s2"), tab("bot1"), tab("s3"), tab("s5"), tab("s6"), tab("s7"), place("routines")];
const RIGHT = [place("services"), tab("bot2"), tab("s9"), tab("s10")];
/** As it was left: 12 tabs, and a chat open. */
const LEFT = { "crew:tabs": JSON.stringify({ version: 3, state: { strips: { w2: { middle: { tabs: MIDDLE, active: "session:s1", trail: [] }, right: { tabs: RIGHT, active: "session:bot2", trail: [] } } } } }) };

/** What goes into the page before the window's own scripts. */
const before = (which, trip = 0) => `
  if (!localStorage.length) for (const [key, value] of Object.entries(${JSON.stringify(LEFT)})) localStorage.setItem(key, value);
  (${sockets})(${JSON.stringify(String(machines))}, ${trip});
  (${windowProbe})();
  ${which === "names" ? `(${whoDraws})();` : ""}`;

async function windowOn(browser, which = "plain", trip = 0) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.addInitScript(before(which, trip));
  await page.goto(`${address}/${which}/`);
  await page.waitForFunction(() => window.probe.seen.chat > 0 && window.probe.seen.sidebar > 0);
  return page;
}

/** All that comes by itself after the first load is in. */
async function rested(page) {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const before = JSON.stringify(window.crewd.traffic(false));
        setTimeout(() => resolve(JSON.stringify(window.crewd.traffic(false)) === before), 400);
      }),
  );
}

const strip = (page, side) => page.getByRole("tablist", { name: side === "middle" ? "Tabs" : "Right side tabs", exact: true });
const tabAt = (page, side, at) => strip(page, side).getByRole("tab").nth(at);
const pressTo = async (page, where, press) => {
  await page.evaluate((where) => window.probe.arm(where), where);
  await press();
  return page.evaluate(() => window.probe.shown);
};
const chatIs = (id) => `.win-main .talk-row[data-row^="${id}-"]`;

/** The processor time of a page's own thread, and of all its browser, in milliseconds a second. */
async function processor(browser, page) {
  const read = async () => {
    const [{ metrics }, { processInfo }] = await Promise.all([page.send("Performance.getMetrics"), browser.send("SystemInfo.getProcessInfo")]);
    const of = (name) => metrics.find((one) => one.name === name).value * 1000;
    return { at: performance.now(), thread: of("TaskDuration"), script: of("ScriptDuration"), style: of("RecalcStyleDuration") + of("LayoutDuration"), all: processInfo.reduce((sum, { cpuTime }) => sum + cpuTime * 1000, 0) };
  };
  const from = await read();
  return async () => {
    const to = await read();
    const seconds = (to.at - from.at) / 1000;
    return Object.fromEntries(["thread", "script", "style", "all"].map((what) => [what, (to[what] - from[what]) / seconds]));
  };
}

const TRACED = ["toplevel", "devtools.timeline", "blink.user_timing"];
/** The longest task of the page's own thread between two marks, in processor time, and what most of it was. */
function longestTasks(trace) {
  const { traceEvents } = JSON.parse(trace.toString());
  const calls = new Map();
  for (const { name, pid, tid, args } of traceEvents) if (name === "thread_name" && args.name === "CrRendererMain") calls.set(`${pid} ${tid}`, 0);
  for (const { name, pid, tid } of traceEvents) if (name === "FunctionCall" && calls.has(`${pid} ${tid}`)) calls.set(`${pid} ${tid}`, calls.get(`${pid} ${tid}`) + 1);
  const page = [...calls].sort((a, b) => b[1] - a[1])[0][0];
  const own = traceEvents.filter(({ pid, tid }) => `${pid} ${tid}` === page);
  const marks = own.filter(({ cat, ph }) => cat === "blink.user_timing" && (ph === "R" || ph === "I"));
  return (part) => {
    const at = (end) => marks.find(({ name }) => name === `${part} ${end}`)?.ts ?? NaN;
    const [from, to] = [at("from"), at("to")];
    const inside = own.filter(({ ts, dur = 0 }) => ts + dur > from && ts < to);
    const longest = inside.filter(({ name }) => name === "ThreadControllerImpl::RunTask").reduce((most, task) => ((task.tdur ?? 0) > (most?.tdur ?? 0) ? task : most), null);
    const parts = {};
    for (const { name, ts, tdur = 0 } of inside) {
      if (longest && ts >= longest.ts && ts < longest.ts + longest.dur && ["FunctionCall", "UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "MinorGC", "MajorGC", "FireAnimationFrame", "TimerFire"].includes(name)) parts[name] = round((parts[name] ?? 0) + tdur / 1000);
    }
    const worked = inside.reduce((sum, { name, tdur = 0 }) => (name === "ThreadControllerImpl::RunTask" ? sum + tdur : sum), 0) / 1000;
    return { ms: (longest?.tdur ?? 0) / 1000, worked, parts };
  };
}

/** Everything a person does while three answers are written, one thing after the other. `each(name, act)` measures one. */
async function useIt(page, each) {
  await each("typing", async () => {
    await page.locator(".win-main [data-write]").focus();
    for (let at = 0; at < 40; at += 1) await page.keyboard.type("abcdefghi "[at % 10], { delay: 40 });
  });
  await each("a tab for the first time", async (take) => {
    for (const [at, id] of [[1, "s2"], [3, "s3"], [4, "s5"], [5, "s6"], [2, "bot1"]]) take(await pressTo(page, chatIs(id), () => tabAt(page, "middle", at).click())); // prettier-ignore
  });
  await each("a tab again", async (take) => {
    for (const [at, id] of [[0, "s1"], [1, "s2"], [2, "bot1"], [3, "s3"], [0, "s1"]]) take(await pressTo(page, chatIs(id), () => tabAt(page, "middle", at).click())); // prettier-ignore
  });
  await each("palette", async (take) => {
    take(await pressTo(page, "[aria-modal=true][data-open] [role=option]", () => page.keyboard.press("Control+k")));
    await page.evaluate(() => window.probe.keys());
    for (const letter of "ledger wor") await page.keyboard.type(letter, { delay: 60 });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator("[aria-modal=true]").waitFor({ state: "detached" });
  });
  const drag = async (from, points) => {
    const { x, y, width, height } = await from.boundingBox();
    const [startX, startY] = [x + width / 3, y + height / 2];
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    for (const [toX, toY] of points(startX, startY)) await page.mouse.move(toX, toY);
    await page.mouse.up();
    await page.waitForTimeout(260);
  };
  const steps = (count, at) => Array.from({ length: count }, (_, step) => at(step / (count - 1)));
  await each("dragging a bot", () => drag(page.locator("[data-bot-rows] [data-bot]").nth(1), (x, y) => steps(60, (at) => [x + 30 * at, y - 160 * Math.sin(at * Math.PI)])));
  await each("dragging a tab", () => drag(tabAt(page, "middle", 3), (x, y) => steps(60, (at) => [x + 300 * Math.sin(at * Math.PI), y + 4 * at])));
  await each("resizing the sidebar", () => drag(page.getByRole("separator", { name: "Resize the sidebar" }), (x, y) => steps(60, (at) => [x + 90 * Math.sin(at * 2 * Math.PI), y])));
  await each("scrolling a chat", async () => {
    await page.mouse.move(700, 400);
    for (let at = 0; at < 60; at += 1) await page.mouse.wheel(0, at < 40 ? -500 : 900);
  });
}

/** The right side shows what a service prints. */
async function readService(page) {
  await tabAt(page, "right", 0).click();
  await page.locator(".win-panel").getByRole("button", { name: "service 1", exact: true }).click();
  await page.locator(".win-panel").getByRole("region", { name: "Output" }).waitFor();
}
/** A machine's links fall, and it takes others after a while. Then until the window has all of its sessions again. */
async function falls(page, far) {
  await go(page, "down", far);
  await page.waitForTimeout(far ? 1200 : 300);
}
async function comesBack(page, far) {
  const before = await page.evaluate(() => window.crewd.traffic(false));
  await go(page, "up", far);
  // All in one, or a list for each workspace, in a build from before.
  await page.waitForFunction(
    ([before, lists]) => {
      const more = (what) => (window.crewd.traffic(false)[what] ?? 0) - (before[what] ?? 0);
      return more("window_snapshot") > 0 || more("session_list") >= lists;
    },
    [before, far ? 5 : 20],
  );
  await rested(page);
}
const go = (page, what, ...given) => page.evaluate(([what, given]) => window.crewd.do(what, ...given), [what, given]);

// ---------- what is measured ----------

async function load() {
  const files = readdirSync(join(dist, "plain/assets"));
  const size = (name) => gzipSync(readFileSync(join(dist, "plain/assets", name))).length / 1000;
  for (let run = 0; run < RUNS; run += 1) {
    const browser = await launch();
    const inUse = machine();
    const page = await windowOn(browser);
    const { sidebar, chat, long, got } = await page.evaluate(() => ({
      ...window.probe.seen,
      long: window.probe.long,
      got: performance.getEntriesByType("resource").filter(({ responseEnd }) => responseEnd <= window.probe.seen.chat).map(({ name }) => name.split("/").at(-1)),
    }));
    const inUseThen = inUse();
    say("first load: sidebar on screen (ms)", sidebar, inUseThen);
    say("first load: chat readable (ms)", chat, inUseThen);
    say("first load: long tasks (ms)", long.reduce((sum, { ms }) => sum + ms, 0), inUseThen);
    await rested(page);
    const asked = await page.evaluate(() => window.crewd.traffic(true));
    say("first load: calls until it rests", Object.values(asked).reduce((sum, count) => sum + count, 0));
    if (run === 0) {
      const weigh = (end) => got.filter((name) => name.endsWith(end) && files.includes(name)).map((name) => [name, size(name)]).sort((a, b) => b[1] - a[1]);
      for (const [end, name] of [[".js", "JS to read a chat"], [".css", "CSS"]]) {
        const list = weigh(end);
        say(`first load: ${name} (KB gzip)`, list.reduce((sum, [, kb]) => sum + kb, 0));
        notes.push(`${name}: ${list.map(([file, kb]) => `${file.replace(/-[\w-]{8}(?=\.)/, "")} ${shown(kb)}`).join(", ")}`);
      }
      notes.push(`calls: ${most(asked)}`);
    }
    const away = await windowOn(browser, "plain", AWAY_MS);
    say("first load: chat readable, crewd away (ms)", await away.evaluate(() => window.probe.seen.chat), inUse());
    await browser.close();
  }
}

const most = (counts, how = 12) => Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, how).map(([name, count]) => `${name} ${count}`).join(", "); // prettier-ignore

async function idle() {
  const TIME = 3000;
  const pause = (ms) => new Promise((over) => setTimeout(over, ms));
  const browser = await bareChrome();
  try {
    const blank = await browser.open(`${address}/blank`);
    await blank.send("Performance.enable", { timeDomain: "threadTicks" });
    const ofNothing = await processor(browser, blank);
    await pause(TIME);
    notes.push(`a blank page: its thread ${shown((await ofNothing()).thread)} ms a second`);

    const page = await browser.open(`${address}/plain/`, before("plain"));
    await page.send("Performance.enable", { timeDomain: "threadTicks" });
    await page.until(() => window.probe?.seen.chat > 0 && window.probe.seen.sidebar > 0);
    // All that comes by itself after the first load is in.
    await pause(3000);
    const go = (what, ids) => page.run((what, ids) => window.crewd.do(what, ids), what, ids);
    const watch = async (name) => {
      await page.run(() => void window.probe.count(true));
      const read = await processor(browser, page);
      await pause(TIME);
      const { thread, script, style, all } = await read();
      const { frame = 0, ...timers } = await page.run(() => window.probe.count(false));
      const moving = await page.run(() => document.getAnimations().filter((one) => one.playState === "running" && one.timeline === document.timeline).length);
      say(`${name}: window's thread (ms a second)`, thread);
      say(`${name}: all of the browser (ms a second)`, all);
      if (name === "nothing on") {
        say(`${name}: frames asked for`, frame);
        say(`${name}: timers fired a second`, (Object.values(timers).reduce((sum, count) => sum + count, 0) * 1000) / TIME);
      }
      return `${name}: script ${shown(script)}, style and layout ${shown(style)} ms a second; ${moving} animations; ${frame} frames asked for; timers: ${most(timers) || "none"}`;
    };
    for (let run = 0; run < RUNS; run += 1) {
      const lines = [await watch("nothing on")];
      // Rows that work, and nothing said: spinners alone.
      await go("work", ["s8", "s12", "s16"]);
      lines.push(await watch("3 at work"));
      await go("rest", ["s8", "s12", "s16"]);
      await go("work", ["bot3", "bot4", "bot5"]);
      lines.push(await watch("3 bots at work"));
      // Behind another, while they write.
      await go("stream", ["bot3", "bot4", "bot5"]);
      await blank.inFront();
      await page.until(() => document.visibilityState === "hidden");
      lines.push(await watch("hidden, 3 at work"));
      await page.inFront();
      await page.until(() => document.visibilityState === "visible");
      await go("rest", ["bot3", "bot4", "bot5"]);
      await pause(300);
      if (run === RUNS - 1) notes.push(...lines);
    }
    notes.push(`watching with 12 tabs: ${most(await page.run(() => window.probe.watching))}`);
  } finally {
    await browser.close();
  }
}

/** What is timed by frames. */
async function live() {
  const parts = [...(wants("live") ? ["live"] : []), ...(wants("bursts") ? ["bursts"] : [])];
  if (!parts.length) return;
  for (let run = 0; run < RUNS; run += 1) {
    const browser = await launch();
    const page = await windowOn(browser);
    await rested(page);
    await go(page, "stream", STREAMING);
    await readService(page);
    await go(page, "print", 400);
    await browser.startTracing(page, { categories: TRACED });
    const done = [];
    const each = async (name, act) => {
      const took = [];
      const inUse = machine();
      await page.evaluate((name) => (window.probe.keys(), performance.mark(`${name} from`), window.probe.frames(true)), name);
      await act((ms) => took.push(ms));
      const { frames, keys } = await page.evaluate((name) => (performance.mark(`${name} to`), { frames: window.probe.frames(false), keys: window.probe.keys() }), name);
      done.push({ name, frames: frames.slice(1), keys, took, inUse: inUse() });
    };
    if (wants("live")) await useIt(page, each);
    if (wants("bursts")) {
      await each("500 changes in a second", () => go(page, "burst", 500));
      // Its answers stop with it: they are asked for again as they were.
      await page.evaluate(() => window.crewd.traffic(true));
      await each("crewd back", async () => (await falls(page, false), await comesBack(page, false)));
      const asked = await page.evaluate(() => window.crewd.traffic(true));
      say("crewd back: calls", Object.values(asked).reduce((sum, count) => sum + count, 0));
      if (run === 0) notes.push(`crewd back: ${most(asked)}`);
      await each("the other machine gone", () => falls(page, true));
      await each("the other machine back", () => comesBack(page, true));
    }
    const longest = longestTasks(await browser.stopTracing());
    for (const { name, frames, keys, took, inUse } of done) {
      const task = longest(name);
      const sorted = frames.toSorted((a, b) => a - b);
      say(`${name}: worst frame (ms)`, sorted.at(-1), inUse);
      say(`${name}: 95 of 100 frames under (ms)`, sorted[Math.floor(sorted.length * 0.95)], inUse);
      say(`${name}: longest task (ms)`, task.ms, inUse);
      say(`${name}: work a frame (ms)`, task.worked / sorted.length, inUse);
      if (took.length) say(`${name}: press to screen (ms)`, Math.max(...took), inUse);
      if (keys.length > 4) say(`${name}: key to letter, worst (ms)`, Math.max(...keys), inUse);
      if (run === 0) notes.push(`${name}, its longest task: ${most(task.parts, 6)}`);
    }
    await browser.close();
  }
}

/** Who draws while it is used, and what stays behind after a long day. Both are counts: other work beside them does not change them. */
async function draws() {
  if (!wants("draws")) return;
  const browser = await launch();
  const page = await windowOn(browser, "names");
  await rested(page);
  await go(page, "stream", STREAMING);
  await readService(page);
  await go(page, "print", 400);
  const tell = (name, { commits, who }, by = 1) => {
    const rows = Object.entries(who).sort((a, b) => b[1].drawn + b[1].made - a[1].drawn - a[1].made);
    const sum = rows.reduce((sum, [, { drawn, made }]) => sum + drawn + made, 0);
    notes.push(`${name}: ${shown(commits / by)} commits, ${shown(sum / by)} drawn: ${rows.slice(0, 14).map(([who, { drawn, made }]) => `${who} ${shown((drawn + made) / by)}`).join(", ")}`); // prettier-ignore
    return rows;
  };
  const second = async () => {
    await page.evaluate(() => window.drawn());
    await page.waitForTimeout(2000);
    return page.evaluate(() => window.drawn());
  };
  const alone = await second();
  tell("a second of 3 being written", alone, 2);
  const asked = [];
  // What is typed is the browser's: a key draws what the answers draw anyway, and the button that sends, once.
  await go(page, "quiet");
  // The last of them on screen, and the row that says so.
  await second();
  await useIt(page, async (name, act) => {
    await page.evaluate(() => (window.drawn(), window.crewd.traffic(true)));
    await act(() => {});
    asked.push(`${name}: ${most(await page.evaluate(() => window.crewd.traffic(true)), 5) || "none"}`);
    const now = await page.evaluate(() => window.drawn());
    const rows = tell(name, now, name === "typing" ? 40 : 1);
    if (name === "typing") say("typing: drawn by a key", rows.reduce((sum, [, { drawn, made }]) => sum + drawn + made, 0) / 40);
  });
  notes.push(`calls while it is used: ${asked.join("; ")}`);
  for (const [name, act] of [
    ["500 changes in a second", () => go(page, "burst", 500)],
    ["crewd back", async () => (await falls(page, false), await comesBack(page, false))],
    ["the other machine gone", () => falls(page, true)],
    ["the other machine back", () => comesBack(page, true)],
  ]) {
    await page.evaluate(() => window.drawn());
    await act();
    tell(name, await page.evaluate(() => window.drawn()));
  }
  await browser.close();
}

async function life() {
  if (!wants("life")) return;
  const browser = await launch();
  const page = await windowOn(browser, "names");
  await rested(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  // What Playwright waits for by a selector it also holds on to: here only locators are used, or it would be its own leak that is counted.
  const weigh = async () => {
    for (let time = 0; time < 2; time += 1) await cdp.send("HeapProfiler.collectGarbage");
    const { metrics } = await cdp.send("Performance.getMetrics");
    const of = (name) => metrics.find((one) => one.name === name).value;
    const here = await page.evaluate(() => {
      // How much is in each store: what its keys are, and what is in those that hold others.
      const sizes = {};
      for (const [file, module] of Object.entries(window.stores)) {
        for (const [name, use] of Object.entries(module)) {
          if (typeof use?.getState !== "function") continue;
          sizes[`${file.split("/").at(-1).replace(".ts", "")}.${name}`] = JSON.stringify(use.getState())?.length ?? 0;
        }
      }
      return { sizes, kept: Object.entries(localStorage).reduce((sum, [key, value]) => sum + key.length + value.length, 0), watching: Object.values(window.probe.watching).reduce((a, b) => a + b, 0) };
    });
    return { heap: of("JSHeapUsedSize") / 1e6, nodes: of("Nodes"), listeners: of("JSEventListeners"), ...here };
  };
  const rows = page.locator(".win-list section[aria-label=Sessions]");
  await rows.getByRole("button", { name: "Show more" }).click();
  // Past those that have a tab.
  const names = (await rows.locator("button[title]").evaluateAll((all) => all.map((row) => row.title))).slice(12);
  const cycle = async (at) => {
    // Another chat each time, from the sidebar, then its tab closed; the palette; another workspace, and back.
    if (await rows.getByRole("button", { name: "Show more" }).count()) await rows.getByRole("button", { name: "Show more" }).click();
    await rows.locator(`button[title="${names[at]}"]`).click();
    await page.locator(".win-main .talk-row").first().waitFor();
    await page.keyboard.press("Control+k");
    await page.locator("[aria-modal=true][data-open]").first().waitFor();
    await page.keyboard.type("led");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator("[aria-modal=true]").waitFor({ state: "detached" });
    await strip(page, "middle").locator("[data-tab]:has([aria-selected=true])").getByRole("button", { name: /^Close/ }).dispatchEvent("click");
    await page.keyboard.press("Control+Alt+]");
    await page.waitForFunction(() => !document.querySelector(".win-list [data-bot=bot1]"));
    await page.keyboard.press("Control+Alt+[");
    await page.locator(".win-list [data-bot=bot1]").first().waitFor();
  };
  // The first ones load code and fill what is kept to go back to.
  for (let at = 0; at < 12; at += 1) await cycle(at);
  const from = await weigh();
  for (let at = 12; at < 42; at += 1) await cycle(at);
  const to = await weigh();
  say("30 cycles: heap grown (MB)", to.heap - from.heap);
  say("30 cycles: nodes grown", to.nodes - from.nodes);
  say("30 cycles: listeners grown", to.listeners - from.listeners);
  say("30 cycles: watched elements grown", to.watching - from.watching);
  say("localStorage (KB)", to.kept / 1000);
  notes.push(`after 42 cycles: heap ${shown(to.heap)} MB, ${to.nodes} nodes, ${to.listeners} listeners, ${to.watching} watched`);
  const grown = Object.entries(to.sizes).filter(([name, size]) => size > (from.sizes[name] ?? 0) * 1.02 + 50);
  notes.push(`stores, in letters: ${most(to.sizes, 8)}; grown in 30 cycles: ${grown.map(([name, size]) => `${name} by ${size - (from.sizes[name] ?? 0)}`).join(", ") || "none"}`);
  await browser.close();
}

const began = performance.now();
const inUse = machine();
try {
  // What works hard goes alone, or it would take time from the others' frames. A window at rest takes nothing, and what is counted can wait for a processor.
  if (wants("load")) await load();
  await Promise.all([live(), wants("idle") && idle()]);
  await Promise.all([draws(), life()]);
} finally {
  server.close();
  if (!flag("built")) rmSync(dist, { recursive: true, force: true });
}

// ---------- what it says ----------

let missed = 0;
let untold = 0;
const table = {};
console.log(`      ${"".padEnd(56)}${"median".padStart(8)}${"worst".padStart(8)}${"most".padStart(8)}`);
for (const [name, unsorted] of said) {
  const values = unsorted.toSorted((a, b) => a - b);
  const [median, worst, target] = [values[(values.length - 1) >> 1], values.at(-1), TARGETS[name]];
  table[name] = { median: round(median), worst: round(worst) };
  // A slow frame may be somebody else's on this machine; what is counted is the window's every time.
  const counts = name.includes("(ms") ? median : worst;
  // Not `>`: what could not be measured is a miss.
  const miss = target !== undefined && !(counts <= target);
  const isBusy = miss && busy.get(name) > 0.5;
  if (isBusy) untold += 1;
  else if (miss) missed += 1;
  console.log(`${isBusy ? "BUSY" : miss ? "MISS" : target === undefined ? "    " : "ok  "}  ${name.padEnd(56)}${shown(median).padStart(8)}${shown(worst).padStart(8)}${String(target ?? "").padStart(8)}`);
}
console.log(`\n${notes.join("\n")}`);
if (untold) console.log(`\n${untold} could not be told from the machine being busy: not measured, and not a pass`);
console.log(`\n${Math.round((performance.now() - began) / 1000)} s, with ${Math.round(inUse() * 100)}% of the machine in use`);
for (const error of new Set(errors)) console.log(`error: ${error}`);
if (flag("json")) writeFileSync(flag("json"), JSON.stringify({ table, notes }, null, 2));
process.exit(missed || errors.length ? 1 : untold ? 2 : 0);
