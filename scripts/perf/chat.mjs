// How a chat performs in a production build of the window, on a made-up crewd: a session of 5000 blocks and a bot of 2000, with
// long outputs. No daemon, no profile and no port: the page's own socket is replaced by one that answers from memory.
//
// It is measured several times, and what counts for a time is the median, with the worst beside it. One browser at a time: two take time from each other.
//
// A frame can come late for the page, or for the machine: other work, and processors that change speed or are of two kinds, make the same work take
// up to eight times as long from one moment to the next. So each frame also does a small piece of work that is always the same, a yardstick, and a
// time that misses its target is looked into. The trace says what the page's own thread worked then, and the yardstick how slow the processor was
// for it. The same rows with none of our code are scrolled right after too, as a control. When the page's work fits, at the speed the processor
// had in the rest of the run, or the control was late as well, that run is the machine's: it is shown with its reasons and does not count, and
// another takes its place. Without two that count it says BUSY: that number was not measured, and is not a pass. No target is any wider for it.
//
//   node scripts/perf/chat.mjs            → builds, measures, and exits with 1 if a target is missed, or 2 if one could not be measured (two to four minutes)
//   node scripts/perf/chat.mjs --built=<dir>   → measures a build that is already there
//   node scripts/perf/chat.mjs --trace=<file>  → keeps the Chrome trace of the first run's streaming
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "../../dev/prototype/crew/tools/browser.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const flag = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

/** An odd number, so the median is one of them. Up to as many more while there are not enough that count. */
const RUNS = 3;
const ENOUGH = 2;
/** What each number may be at most. */
const TARGETS = {
  "open, data to first text (ms)": 100,
  "back to a recent chat (ms)": 50,
  "back to one read far up (ms)": 50,
  "scrolling up through it, worst frame (ms)": 32,
  "scrolling up through it, longest task (ms)": 32,
  "scrolling back down, worst frame (ms)": 32,
  "rows drawn by a streamed delta": 1,
  "streaming, longest task (ms)": 16,
  "typing while it streams, worst key (ms)": 16,
  "a chat that opens moved (px)": 0,
  "the line being read moved, going up (px)": 1,
  "the line being read moved, going down (px)": 1,
};
/** What a frame has, at 60 a second, and from how long on one came late. */
const FRAME = 1000 / 60;
const LATE = 20;

const built = flag("built");
const dist = built ?? mkdtempSync(join(tmpdir(), "crew-chat-"));
if (!built) execFileSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist, "--emptyOutDir", "--logLevel", "error"], { cwd: ROOT, stdio: "inherit" });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const TRACED = ["toplevel", "devtools.timeline", "blink.user_timing"];
const errors = [];
const shown = (value) => String(Math.round(value * 10) / 10);
/** What each run said, by name: a value, and why it is the machine's when it is. */
const said = new Map();
const counted = (name) => said.get(name).filter(({ excuse }) => !excuse);
const untold = (names) => names.filter((name) => counted(name).length < ENOUGH);
try {
  for (const part of [reading, writing]) await several(part);
} finally {
  if (!built) rmSync(dist, { recursive: true, force: true });
}

async function several(part) {
  let names = [];
  for (let run = 0; run < RUNS || (run < 2 * RUNS && untold(names).length > 0); run += 1) {
    const browser = await launch();
    try {
      const { page, row } = await windowIn(browser);
      const results = await part(browser, page, row, run);
      names = Object.keys(results);
      for (const name of names) said.set(name, [...(said.get(name) ?? []), typeof results[name] === "object" ? results[name] : { value: results[name] }]);
    } finally {
      await browser.close();
    }
  }
}

/** The window on the made-up crewd, warm: the chat's code is loaded, as it is after the first chat of the day. */
async function windowIn(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route("http://localhost/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = join(dist, path === "/" ? "index.html" : path);
    try {
      return route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    } catch {
      return route.fulfill({ status: 404, body: "" });
    }
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.addInitScript(fakeCrewd);
  await page.addInitScript(probes, LATE);
  await page.goto("http://localhost/");
  const row = (name) => page.locator(`.win-list button[title="${name}"]`);
  await row("Heavy session").waitFor();
  await row("Small 1").click();
  await page.waitForSelector(".talk-row");
  return { page, row };
}

async function goBack(page, target) {
  await page.evaluate(() => window.probe.nextPaint(null));
  await target.click();
  return page.evaluate(() => window.probe.painted);
}

async function reading(browser, page, row) {
  const results = {};
  // Opening: from the page's arrival to the first text on screen, three chats that were never open.
  const opened = [];
  for (const name of ["Heavy session", "Heavy bot", "Medium"]) {
    await page.evaluate((name) => window.probe.nextPaint(name), name);
    await row(name).click();
    opened.push(await page.evaluate(() => window.probe.painted));
    // Until it is known that it did not move.
    await page.evaluate(() => window.probe.settled);
  }
  results["open, data to first text (ms)"] = Math.max(...opened);

  // Back to one that was open, at its end.
  const back = [];
  for (const name of ["Heavy session", "Heavy bot", "Heavy session", "Heavy bot", "Heavy session"]) back.push(await goBack(page, row(name)));
  results["back to a recent chat (ms)"] = Math.max(...back);

  results["a chat that opens moved (px)"] = await page.evaluate(() => window.probe.jumped);
  results["the line being read moved, going up (px)"] = await page.evaluate(() => window.probe.holds(-1));

  // Up through all of it, as fast as a wheel goes, then down again.
  await page.mouse.move(900, 400);
  await browser.startTracing(page, { categories: TRACED });
  const up = await wheel(page, -900, () => document.querySelector(".talk-row")?.dataset.row === "heavy-0" && document.querySelector(".talk-view").scrollTop < 60);
  const upTrace = await browser.stopTracing();
  results["scrolling up through it, longest task (ms)"] = longestTask(upTrace, TARGETS["scrolling up through it, longest task (ms)"]);
  results["rows drawn after reading all of it"] = await page.locator(".talk-row").count();
  results["heap after reading all of it (MB)"] = await page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1e6));
  const still = await withNoCode();
  results["the line being read moved, going down (px)"] = await page.evaluate(() => window.probe.holds(1));
  await browser.startTracing(page, { categories: TRACED });
  const down = await wheel(page, 1800, () => document.querySelector(".talk-row:last-child").dataset.row === "heavy-4999");
  const downTrace = await browser.stopTracing();
  const control = await scrollStill(still);
  results["scrolling up through it, worst frame (ms)"] = worstFrame(up, upTrace, control);
  results["scrolling back down, worst frame (ms)"] = worstFrame(down, downTrace, control);

  // Back to one that was left far up in it.
  for (let at = 0; at < 40; at += 1) await page.mouse.wheel(0, -900);
  await goBack(page, row("Small 2"));
  results["back to one read far up (ms)"] = await goBack(page, row("Heavy session"));
  return results;

  async function wheel(page, by, done) {
    await page.evaluate(() => window.probe.frames(true));
    const deadline = Date.now() + 25_000;
    while (!(await page.evaluate(done)) && Date.now() < deadline) await page.mouse.wheel(0, by);
    if (Date.now() >= deadline) errors.push("the end of the chat was never reached");
    return page.evaluate(() => window.probe.frames(false));
  }

  /** The window as it is drawn now, in a page with its styles and no script. */
  async function withNoCode() {
    const html = await page.evaluate(() => {
      const css = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n");
      const body = document.body.cloneNode(true);
      for (const script of body.querySelectorAll("script")) script.remove();
      return `<!doctype html><html><head><style>${css}</style></head>${body.outerHTML}</html>`;
    });
    const still = await page.context().newPage();
    await still.addInitScript(probes, LATE);
    await still.goto("about:blank");
    await still.setContent(html);
    await still.mouse.move(900, 400);
    return still;
  }

  /** The control: down through those rows and up again, as fast. */
  async function scrollStill(still) {
    let worst = 0;
    for (let turn = 0; turn < 2; turn += 1) {
      worst = Math.max(worst, await wheel(still, 1800, () => { const view = document.querySelector(".talk-view"); return view.scrollHeight - view.scrollTop - view.clientHeight < 2; }));
      worst = Math.max(worst, await wheel(still, -900, () => document.querySelector(".talk-view").scrollTop < 2));
    }
    await still.close();
    return worst;
  }
}

async function writing(browser, page, row, run) {
  const results = {};
  await row("Heavy session").click();
  // With all of it read, which is the most there can be behind what is written.
  await page.evaluate(() => window.probe.readAll());
  await page.getByRole("button", { name: "Go to the end" }).click();

  // An answer that streams, 60 pieces a second, with someone typing under it.
  await page.evaluate(() => {
    const field = document.createElement("textarea");
    field.id = "field";
    document.querySelector(".chat-foot").append(field);
  });
  await page.locator("#field").focus();
  await browser.startTracing(page, { ...(flag("trace") && run === 0 && { path: flag("trace") }), categories: TRACED });
  await page.evaluate(() => window.probe.frames(true));
  const streamed = page.evaluate(() => window.probe.stream("heavy", 420));
  for (let at = 0; at < 60; at += 1) await page.keyboard.type("abcdefghij"[at % 10], { delay: 60 });
  results["rows drawn by a streamed delta"] = await streamed;
  results["streaming, longest task (ms)"] = longestTask(await browser.stopTracing(), TARGETS["streaming, longest task (ms)"]);
  await page.evaluate(() => window.probe.frames(false));
  results["typing while it streams, worst key (ms)"] = await page.evaluate(() => window.probe.keys());

  await page.evaluate(() => window.probe.readWhileStreaming("heavy"));
  if ((await page.locator("#field").inputValue()).length !== 60) errors.push("what was typed did not all get there");

  return results;
}

/** What a trace says of the page's own thread: its tasks, where reading, drawing, layout and paint all are; the frames that came late; and how slow the processor was at a moment, from 1 up. */
function readTrace(trace) {
  const events = JSON.parse(trace.toString()).traceEvents.sort((a, b) => a.ts - b.ts);
  const calls = new Map();
  for (const { name, pid, tid } of events) if (name === "FunctionCall") calls.set(`${pid} ${tid}`, (calls.get(`${pid} ${tid}`) ?? 0) + 1);
  const page = [...calls].sort((a, b) => b[1] - a[1])[0][0];
  // Marked by `probe.frames`. One ends before the next begins.
  const spans = { late: [], yardstick: [] };
  for (const { name, ph, ts } of events) {
    if (ph === "b") spans[name]?.push({ from: ts, to: ts });
    if (ph === "e" && spans[name]) spans[name].at(-1).to = ts;
  }
  const long = ({ from, to }) => to - from;
  const usual = spans.yardstick.map(long).sort((a, b) => a - b)[Math.floor(spans.yardstick.length / 10)];
  /** By the yardsticks just before, in it, and just after. */
  const slowness = (from, to) => {
    const near = spans.yardstick.filter((one) => one.to > from - 1000 * FRAME && one.from < to + 1000 * FRAME).map(long);
    return near.length ? Math.max(1, near.reduce((sum, one) => sum + one, 0) / near.length / usual) : 1;
  };
  return { tasks: events.filter(({ name, pid, tid }) => name === "ThreadControllerImpl::RunTask" && `${pid} ${tid}` === page), late: spans.late, slowness };
}

/** Work in processor time, without what it waited for one, and what it is at the processor's usual speed. */
function worked(ms, slow) {
  return { ms, slow, usual: ms / slow };
}
function heaviest(works) {
  return works.reduce((most, one) => (one.usual > most.usual ? one : most), worked(0, 1));
}
function saidOf({ ms, slow, usual }) {
  return `worked ${shown(ms)} ms with the processor ${shown(slow)} times as slow as usual, which is ${shown(usual)} ms of work`;
}

function longestTask(trace, target) {
  const { tasks, slowness } = readTrace(trace);
  const value = tasks.reduce((most, { dur = 0 }) => Math.max(most, dur / 1000), 0);
  if (value <= target) return value;
  const work = heaviest(tasks.filter(({ dur = 0 }) => dur / 1000 > target).map(({ ts, dur, tdur = dur }) => worked(tdur / 1000, slowness(ts, ts + dur))));
  return { value, why: `a task ${saidOf(work)}`, excuse: work.usual <= target };
}

function worstFrame(value, trace, control) {
  if (value <= LATE) return value;
  const { tasks, late, slowness } = readTrace(trace);
  const workIn = ({ from, to }) =>
    tasks.reduce((sum, { ts, dur = 0, tdur = dur }) => (dur && ts < to && ts + dur > from ? sum + (tdur * (Math.min(ts + dur, to) - Math.max(ts, from))) / dur : sum), 0) / 1000;
  const work = heaviest(late.map((frame) => worked(workIn(frame), slowness(frame.from, frame.to))));
  return { value, why: `in a late frame the page ${saidOf(work)}; the worst frame of the same rows with no code was ${shown(control)} ms`, excuse: work.usual < FRAME || control > LATE };
}

let missed = 0;
let busy = 0;
console.log(`      ${"".padEnd(44)}${"median".padStart(8)}${"worst".padStart(8)}${"most".padStart(8)}`);
for (const [name, runs] of said) {
  const enough = untold([name]).length === 0;
  const values = (enough ? counted(name) : runs).map(({ value }) => value).sort((a, b) => a - b);
  const [median, worst, most] = [values[Math.floor(values.length / 2)], values.at(-1), TARGETS[name]];
  // A slow frame may be somebody else's on this machine; what moved, or was drawn again, is the chat's every time.
  const counts = name.endsWith("(ms)") ? median : worst;
  // Not `>`: what could not be measured is a miss.
  const miss = enough && most !== undefined && !(counts <= most);
  if (miss) missed += 1;
  if (!enough) busy += 1;
  console.log(`${!enough ? "BUSY" : miss ? "MISS" : most === undefined ? "    " : "ok  "}  ${name.padEnd(44)}${shown(median).padStart(8)}${shown(worst).padStart(8)}${String(most ?? "").padStart(8)}`);
  for (const { value, why, excuse } of runs) if (why) console.log(`        ${shown(value)} ms, ${excuse ? "the machine's, not counted" : "the page's"}: ${why}`);
}
if (busy) console.log(`\n${busy} could not be told from the machine being busy: not measured, and not a pass`);
for (const error of new Set(errors)) console.log(`error: ${error}`);
process.exit(missed || errors.length ? 1 : busy ? 2 : 0);

/** In the page: a crewd that answers from memory, and says what it is told to. */
function fakeCrewd() {
  const WORDS = "the ledger keeps every amount in cents and the worker reads them back once a night to compare both sides before it writes".split(" ");
  const prose = (seed, count) => Array.from({ length: count }, (_, at) => WORDS[(seed * 7 + at * 3) % WORDS.length]).join(" ");
  const output = (seed, lines) => Array.from({ length: lines }, (_, at) => `${String(at).padStart(5, "0")}  ok  src/ledger/part${(seed + at) % 90}.ts  ${prose(seed + at, 9)}`).join("\n");
  const answer = (n) =>
    [
      `## Message ${n} of the ledger\n\n${prose(n, 50)}. **${prose(n + 1, 4)}**, then \`amount_${n}\` and [the notes](https://example.com/${n}).`,
      `${prose(n + 2, 40)}.\n\n- ${prose(n, 12)}\n- ${prose(n + 4, 9)}\n- ${prose(n + 5, 14)}`,
      n % 3 ? `${prose(n + 6, 60)}.` : `| File | Lines | Why |\n|---|---:|---|\n| a.ts | ${n} | ${prose(n, 5)} |\n| b.ts | 12 | ${prose(n + 1, 6)} |\n\n\`\`\`ts\n${output(n, 12)}\n\`\`\``,
    ].join("\n\n");
  const START = Date.now() - 6e8;
  const TOOLS = [
    (n) => ({ kind: "command", command: `npm test -- ledger${n}`, exitCode: 0, output: output(n, 160) }),
    (n) => ({ kind: "file", path: `/repo/src/ledger/part${n}.ts`, preview: output(n, 120) }),
    (n) => ({ kind: "edit", path: `/repo/src/ledger/part${n}.ts`, added: 3, removed: 1, hunks: [{ before: prose(n, 12), after: prose(n + 1, 30) }] }),
    (n) => ({ kind: "search", query: `amount_${n}`, matches: 3, output: output(n, 40) }),
  ];
  /** A turn is a question, two runs of calls with a word between them, and an answer: 14 blocks. */
  const make = (id, count) =>
    Array.from({ length: count }, (_, at) => {
      const step = at % 14;
      const n = Math.floor(at / 14) + 1;
      const block = { id: `${id}-${at}`, at: START + at * 9000, text: "" };
      if (step === 0) return { ...block, role: "user", text: `Message ${n} : ${prose(n, 8 + (n % 40))}` };
      if (step === 13) return { ...block, role: "assistant", text: answer(n), usage: { durationMs: 100_000 } };
      if (step === 6) return { ...block, role: "assistant", text: `${prose(at, 22)}.` };
      if (step === 1 || step === 7) return { ...block, role: "reasoning", text: `${prose(at, 60)}.` };
      const detail = TOOLS[at % 4](at);
      return { ...block, role: "tool", text: detail.kind, tool: { callId: `${id}-c${at}`, name: detail.kind, title: detail.kind, status: at % 37 ? "completed" : "failed", detail } };
    });

  const chats = { heavy: make("heavy", 5000), bot: make("bot", 2002), medium: make("medium", 300) };
  for (let at = 1; at <= 12; at += 1) chats[`small${at}`] = make(`small${at}`, 28);
  const names = { heavy: "Heavy session", bot: "Heavy bot", medium: "Medium" };
  const sessions = Object.keys(chats).map((id, at) => ({
    id, workspaceId: "w", kind: id === "bot" ? "bot" : "terminal", name: names[id] ?? id.replace("small", "Small "), provider: "claude", model: "", effort: "", providerSessionId: null,
    worktree: null, description: "", notifications: true, autonomy: "auto", status: "idle", createdAt: START, updatedAt: START + 1e6 - at,
  }));
  const seqs = {};
  const METHODS = {
    workspace_list: () => [{ id: "w", name: "Ledger", path: "/repo", createdAt: 1 }],
    session_list: () => sessions,
    settings_list: () => [],
    active_workspace_get: () => "w",
    state_get: () => null,
    transcript_tail: ({ sessionId, limit = 200, beforePos }) => {
      const all = chats[sessionId];
      const end = beforePos === undefined ? all.length : Math.max(0, beforePos - 1);
      const from = Math.max(0, end - Math.min(limit, 500));
      return { blocks: all.slice(from, end), fromPos: end > from ? from + 1 : 0, toPos: end, more: from > 0, working: false, status: "idle", seq: seqs[sessionId] ?? 0 };
    },
  };

  let live = null;
  window.WebSocket = class extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      super();
      live = this;
      setTimeout(() => this.onopen?.({}));
    }
    say(message) {
      this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
    }
    send(text) {
      const { id, auth, method, params } = JSON.parse(text);
      if (auth) return void setTimeout(() => this.say({ event: "hello", payload: { protocol: 1, version: "0", boot: "b", node: "n", caps: [] } }));
      const known = METHODS[method];
      // As JSON, like a real answer: reading it is part of opening a chat.
      const answer = JSON.stringify(known ? { id, ok: true, result: known(params) } : { id, ok: false, error: "Unknown method" });
      setTimeout(() => {
        if (method === "transcript_tail") window.probe.arrived = performance.now();
        this.say(answer);
      }, 2);
    }
    close() {}
  };
  window.crewd = {
    hear: (event, payload) => live.say({ event, payload }),
    apply: (sessionId, event) => live.say({ event: "transcript-apply", payload: { sessionId, seq: (seqs[sessionId] = (seqs[sessionId] ?? 0) + 1), event } }),
  };
  const nothing = async () => {};
  window.crewHost = {
    daemonInfo: async () => ({ url: "ws://localhost/ws", token: "t" }),
    homeDir: async () => "/home",
    onNotificationClick: () => () => {},
    notify: nothing,
    notifications: { beep() {}, status: async () => "granted", openSettings: nothing, setBadge() {}, dismiss() {} },
  };
}

/** In the page: what is measured where it happens. */
function probes(LATE) {
  const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  /** Where an element is painted in the next frame. Asked in between, it may be where it never is seen. */
  const topOnScreen = (element) =>
    new Promise((resolve) => {
      const watch = new IntersectionObserver(([seen]) => {
        watch.disconnect();
        resolve(seen.boundingClientRect.top);
      });
      watch.observe(element);
    });
  const presses = [];
  addEventListener("keydown", (event) => {
    const from = event.timeStamp;
    // Everything that key costs, up to its letter being on screen: the wait for the frame is not work.
    const begun = performance.now();
    requestAnimationFrame(() => {
      const frame = performance.now();
      setTimeout(() => presses.push(begun - from + (performance.now() - frame)));
    });
  }, true);

  let stopFrames = () => {};
  let turned = 1;
  let worst = 0;
  window.probe = {
    arrived: 0,
    painted: null,
    jumped: 0,
    settled: null,
    /** Arms a clock that stops when another chat's text is on screen: from its data's arrival, or, with no data to come, from the press. */
    nextPaint(name) {
      const before = document.querySelector(".talk-row")?.dataset.row;
      this.arrived = 0;
      this.painted = new Promise((resolve) => {
        addEventListener("click", (event) => {
          const pressed = event.timeStamp;
          const look = () => {
            const row = document.querySelector(".talk-row");
            if (!row || row.dataset.row === before) return requestAnimationFrame(look);
            if (name) this.settled = this.settle();
            void painted().then(() => resolve(performance.now() - (name ? probe.arrived : pressed)));
          };
          requestAnimationFrame(look);
        }, { capture: true, once: true });
      });
    },
    /** How far the end goes after it is first seen: a chat opens there, and stays. */
    async settle() {
      const end = document.querySelector(".talk-row:last-child");
      const from = await topOnScreen(end);
      for (let frame = 0; frame < 8; frame += 1) this.jumped = Math.max(this.jumped, Math.abs((await topOnScreen(end)) - from));
    },
    /** The longest a frame took to come, while it runs. A late one is marked, to be found in the trace, and so is a piece of work that is always the same. */
    frames(on) {
      stopFrames();
      if (!on) return worst;
      worst = 0;
      let last = performance.now();
      const next = (now) => {
        if (now - last > LATE) performance.measure("late", { start: last, end: now });
        const start = performance.now();
        for (let at = 0; at < 60_000; at += 1) turned = (turned * 48271) % 2147483647;
        performance.measure("yardstick", { start, end: performance.now() });
        worst = Math.max(worst, now - last);
        last = now;
        frame = requestAnimationFrame(next);
      };
      let frame = requestAnimationFrame(next);
      stopFrames = () => cancelAnimationFrame(frame);
    },
    /** Goes up to the chat's very first row. */
    async readAll() {
      const first = () => document.querySelector(".talk-row")?.dataset.row;
      while (!first()?.startsWith("heavy")) await painted();
      const view = document.querySelector(".talk-view");
      while (first() !== "heavy-0") {
        view.scrollTop = 1;
        await painted();
      }
    },
    /** Goes up in jumps, each to where more is drawn or read, or down to the last row drawn, and says how far the line at the top went by itself. */
    async holds(way) {
      const view = document.querySelector(".talk-view");
      let moved = 0;
      for (let jump = 0; jump < 12; jump += 1) {
        view.scrollTop = way > 0 ? view.scrollHeight : Math.max(1, view.scrollTop - 2600);
        await painted();
        const top = view.getBoundingClientRect().top;
        const line = [...view.querySelectorAll(".talk-row")].find((row) => row.getBoundingClientRect().top >= top);
        if (!line) return Infinity;
        const from = await topOnScreen(line);
        for (let frame = 0; frame < 12; frame += 1) moved = Math.max(moved, Math.abs((await topOnScreen(line)) - from));
      }
      return moved;
    },
    /** Streams an answer, a piece a frame, and says how many rows a piece touched at most. */
    async stream(sessionId, pieces) {
      const view = document.querySelector(".talk-view");
      const PIECES = ["The ", "**ledger** ", "keeps `cents`", ", and the worker reads them back once a night. ", "\n\n", "- one more ", "thing\n", "- and another\n\n", "```ts\nconst a = 1;\n", "const b = 2;\n```\n\n"];
      crewd.hear("session-status", { sessionId, status: "working", updatedAt: Date.now() });
      crewd.apply(sessionId, { type: "message.delta", text: "Here " });
      await painted();
      await painted();
      let most = 0;
      let touched = new Set();
      const watch = new MutationObserver((changes) => {
        for (const { target } of changes) {
          const row = (target.nodeType === 1 ? target : target.parentElement)?.closest(".talk-row");
          if (row) touched.add(row);
        }
      });
      watch.observe(view, { childList: true, subtree: true, characterData: true, attributes: true });
      for (let at = 0; at < pieces; at += 1) {
        touched = new Set();
        crewd.apply(sessionId, { type: "message.delta", text: PIECES[at % PIECES.length] });
        await painted();
        most = Math.max(most, touched.size);
      }
      watch.disconnect();
      const end = view.scrollHeight - view.scrollTop - view.clientHeight;
      if (end > 2) console.error(`the stream was not followed: ${end} px from the end`);
      return most;
    },
    /** Goes on with the answer while a word of it is selected, and then while what is over it is being read. */
    async readWhileStreaming(sessionId) {
      const view = document.querySelector(".talk-view");
      const more = async () => {
        for (const text of ["One ", "more ", "**line** ", "of it.\n\n", "And another ", "one, ", "`longer`", ".\n\n"]) crewd.apply(sessionId, { type: "message.delta", text }), await painted();
      };
      crewd.apply(sessionId, { type: "message.delta", text: "\n\nHere it grows" });
      await painted();
      const letters = document.createTreeWalker(view.querySelector(".talk-row:last-child .md > :last-child"), NodeFilter.SHOW_TEXT).nextNode();
      getSelection().setBaseAndExtent(letters, 0, letters, 4);
      for (let at = 0; at < 4; at += 1) await more();
      if (getSelection().toString() !== "Here") console.error(`the selection was lost: "${getSelection()}"`);
      view.scrollTop -= 1200;
      await painted();
      const top = view.getBoundingClientRect().top;
      const line = [...view.querySelectorAll(".talk-row, .md > *")].find((row) => row.getBoundingClientRect().top >= top);
      const from = await topOnScreen(line);
      for (let at = 0; at < 6; at += 1) await more();
      const moved = Math.abs((await topOnScreen(line)) - from);
      if (moved >= 1) console.error(`what was being read moved ${moved} px while more was written`);
    },
    keys: () => (presses.length ? Math.max(...presses) : NaN),
  };
}
