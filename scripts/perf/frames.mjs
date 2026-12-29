// How much of a frame the window's own thread takes, on the machines window.mjs makes up (fakeCrewd.mjs): at 120 Hz there are 8.3 ms for all of it.
// It tells work, in processor time, and not frames a second: those are of the screen and the graphics card it runs on.
//
//   node scripts/perf/frames.mjs --built=<dir>                → <dir>/plain, a build (vite build --outDir <dir>/plain); without it, it is made there
//   node scripts/perf/frames.mjs --url=http://localhost:1420/ → what Vite serves, to tell what development costs
//   … --only=scroll,phone   some of the parts      --slow=1,4   how many times slower the processor is      --runs=3
//   … --css=<rules>         on top of the window's, to see what one costs
//   … --trace=<path>        keeps each trace, with why things were styled again
//   … --json=<file>         keeps the numbers      --why        what most of the time of each part went to
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./browser.mjs";
import { machines, sockets } from "./fakeCrewd.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const flag = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = flag("only")?.split(",");
const slows = (flag("slow") ?? "1,4").split(",").map(Number);
const RUNS = Number(flag("runs")) || 3;
// Something that never ends must not keep the machine from others.
setTimeout(() => (console.error("frames: it took too long"), process.exit(1)), 240_000).unref();
/** A frame at 120 Hz, and one at 60. */
const [FAST, USUAL] = [1000 / 120, 1000 / 60];

let address = flag("url");
let server;
if (!address) {
  const dist = flag("built");
  if (!dist) throw new Error("--built=<dir> or --url=<address>");
  if (!existsSync(join(dist, "plain"))) execFileSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--outDir", join(dist, "plain"), "--emptyOutDir", "--logLevel", "error"], { cwd: ROOT, stdio: "inherit" });
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
  server = createServer((request, response) => {
    const path = new URL(request.url, "http://here").pathname;
    const file = join(dist, path.endsWith("/") ? `${path}index.html` : path);
    if (!existsSync(file)) return response.writeHead(path === "/favicon.ico" ? 204 : 404).end();
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise((up) => server.listen(0, "127.0.0.1", up));
  address = `http://localhost:${server.address().port}/plain/`;
}

const tab = (id) => ({ key: `session:${id}`, kind: "session", sessionId: id });
const LEFT = { "crew:tabs": JSON.stringify({ version: 3, state: { strips: { w2: { middle: { tabs: ["s1", "s2", "bot1", "s3", "s5"].map(tab), active: "session:s1", trail: [] }, right: { tabs: [tab("bot2")], active: "session:bot2", trail: [] } } } } }) };

/** Vite's own socket is not the machines'. Nothing comes by it: a file saved meanwhile would draw the page again. */
function noNews() {
  window.WebSocket = new Proxy(window.WebSocket, {
    construct: (Made, given) => (String(given[1] ?? "").startsWith("vite") ? Object.assign(new EventTarget(), { readyState: 1, send() {}, close() {} }) : new Made(...given)),
  });
}
/** Asks for every frame there is, to tell one from the next. */
function everyFrame() {
  const next = () => requestAnimationFrame(next);
  requestAnimationFrame(next);
}
const before = `
  if (!localStorage.length) for (const [key, value] of Object.entries(${JSON.stringify(LEFT)})) localStorage.setItem(key, value);
  (${sockets})(${JSON.stringify(String(machines))}, 0);
  (${noNews})();
  (${everyFrame})();`;

const go = (page, what, ...given) => page.evaluate(([what, given]) => window.crewd.do(what, ...given), [what, given]);
const times = async (count, act) => {
  for (let at = 0; at < count; at += 1) await act(at);
};
const button = (page, name) => page.getByRole("button", { name, exact: true });

const WINDOW = {
  /** At work, and nothing said: what only turns or shines. */
  working: async (page) => {
    await go(page, "work", ["s1"]);
    await page.locator(".win-main .talk-light").waitFor();
    await page.waitForTimeout(1000);
    await go(page, "rest", ["s1"]);
  },
  answer: async (page) => {
    await go(page, "stream", ["s1", "bot1", "s20"]);
    await page.waitForTimeout(1500);
    await go(page, "rest", ["s1", "bot1", "s20"]);
  },
  /** Down to what is not drawn yet, and back. */
  scroll: async (page) => {
    await page.mouse.move(600, 400);
    await times(90, async (at) => (await page.mouse.wheel(0, at < 60 ? -160 : 200), await page.waitForTimeout(8)));
  },
  chats: async (page) => {
    const tabs = page.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab");
    for (const at of [1, 2, 3, 0]) (await tabs.nth(at).click(), await page.waitForTimeout(250));
  },
  panel: (page) => times(2, async (at) => (await button(page, at % 2 ? "Show the right side" : "Hide the right side").click(), await page.waitForTimeout(600))),
  sidebar: (page) => times(2, async (at) => (await button(page, at % 2 ? "Show sidebar" : "Hide sidebar").click(), await page.waitForTimeout(600))),
  menu: (page) =>
    times(2, async () => {
      await page.locator(".win-main .write-tools [aria-haspopup]").last().click();
      await page.waitForTimeout(350);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
    }),
};
const PHONE = {
  "phone: back and in": async (page) => {
    await times(2, async () => {
      await button(page, "Back").tap();
      await page.waitForTimeout(600);
      await page.locator(".win-list button[title]").nth(2).tap();
      await page.waitForTimeout(600);
    });
  },
  /** From the edge with a finger: there and back, let go of where it was, and then out. */
  "phone: swipe": async (page) => {
    const cdp = await page.context().newCDPSession(page);
    const finger = async (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: 420 }] });
    const over = async (xs) => {
      await finger("touchStart", 4);
      for (const x of xs) (await finger("touchMove", x), await page.waitForTimeout(8));
      await finger("touchEnd");
      await page.waitForTimeout(600);
    };
    const out = Array.from({ length: 30 }, (_, at) => 12 + at * 10);
    await over([...out, ...out.toReversed()]);
    await over(out);
    await page.locator(".win-list button[title]").nth(2).tap();
    await page.waitForTimeout(600);
    await cdp.detach();
  },
  "phone: drawer": async (page) => {
    await times(2, async () => {
      await page.locator(".win-main .write-tools [aria-haspopup]").first().tap();
      await page.waitForTimeout(800);
      await page.evaluate(() => history.back());
      await page.waitForTimeout(700);
    });
  },
  "phone: scroll": async (page) => {
    const cdp = await page.context().newCDPSession(page);
    for (const by of [500, 500, -500]) await cdp.send("Input.synthesizeScrollGesture", { x: 190, y: by > 0 ? 200 : 600, yDistance: by, speed: 1600, gestureSourceType: "touch" });
    await cdp.detach();
  },
  /** The list, from its middle. The first time leaves the chat; a run that follows only scrolls. */
  "phone: list": async (page) => {
    if (await page.getByRole("button", { name: "Back", exact: true }).isVisible()) await button(page, "Back").tap();
    await page.locator(".win-list").waitFor();
    const cdp = await page.context().newCDPSession(page);
    for (const by of [500, 500, -500]) await cdp.send("Input.synthesizeScrollGesture", { x: 190, y: by > 0 ? 280 : 640, yDistance: by, speed: 1600, gestureSourceType: "touch" });
    await cdp.detach();
  },
};

const CATEGORIES = ["toplevel", "devtools.timeline", "blink.user_timing"];
/** Why each thing was styled again, and by which rules: only for a trace that is kept, as they cost. */
const REASONS = ["disabled-by-default-devtools.timeline.invalidationTracking", "disabled-by-default-blink.debug"];
const NAMED = ["FunctionCall", "UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "Commit", "MinorGC", "MajorGC", "HitTest", "EvaluateScript", "UpdateLayer"];

/** The frames of the page's own thread between two marks: what it worked in each, and what was laid out in the middle of a script. */
function framesOf(trace) {
  const { traceEvents } = JSON.parse(trace.toString());
  const mark = traceEvents.find(({ name, cat }) => name === "from" && cat === "blink.user_timing");
  const own = traceEvents.filter(({ pid, tid }) => pid === mark.pid && tid === mark.tid).sort((a, b) => a.ts - b.ts);
  const [from, to] = ["from", "to"].map((end) => own.find(({ name, cat }) => name === end && cat === "blink.user_timing").ts);
  const inside = own.filter(({ ts, ph }) => ts >= from && ts <= to && ph === "X");
  const tasks = inside.filter(({ name }) => name === "ThreadControllerImpl::RunTask");
  const drawn = inside.filter(({ name }) => name === "FireAnimationFrame").map(({ ts }) => ts);
  const frames = [];
  let at = 0;
  let last = null;
  for (const { ts, dur, tdur = 0 } of tasks) {
    let starts = false;
    for (; at < drawn.length && drawn[at] < ts + dur; at += 1) if (drawn[at] >= ts) starts = true;
    if (starts || last === null) frames.push((last = { ms: 0, long: 0 }));
    last.ms += tdur / 1000;
    last.long = Math.max(last.long, tdur / 1000);
  }
  const parts = {};
  // What is inside another of these is the inner one's.
  const open = [];
  let forced = 0;
  let forcedMs = 0;
  let paints = 0;
  let styled = 0;
  for (const { name, ts, dur, tdur = 0, args } of inside) {
    if (!NAMED.includes(name)) continue;
    while (open.length && open.at(-1).end <= ts) open.pop();
    const ms = tdur / 1000;
    if ((name === "Layout" || name === "UpdateLayoutTree") && open.some((one) => one.name === "FunctionCall")) (forced += 1, (forcedMs += ms));
    if (name === "Paint") paints += 1;
    if (name === "UpdateLayoutTree") styled += args.elementCount ?? 0;
    if (open.length) parts[open.at(-1).name] -= ms;
    parts[name] = (parts[name] ?? 0) + ms;
    open.push({ name, end: ts + dur });
  }
  return { frames, parts, forced, forcedMs, paints, styled };
}

const context = async (browser, phone) => {
  const made = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } });
  const page = await made.newPage();
  page.on("pageerror", (error) => console.log(`error: ${error.message}`));
  await page.addInitScript(before);
  await page.goto(address);
  // A phone starts at the list.
  await page.locator(phone ? ".win-list button[title]" : ".win-main .talk-row .md").first().waitFor({ state: "attached", timeout: 60_000 });
  if (phone) await page.locator(".win-list button[title]").nth(2).tap();
  if (flag("css")) await page.addStyleTag({ content: flag("css") });
  await page.waitForTimeout(2500);
  return page;
};

const of = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
const middle = (values) => values.toSorted((a, b) => a - b)[(values.length - 1) >> 1];
const table = {};
const browser = await launch();
console.log(`${"".padEnd(26)}${["frames", "p50", "p95", "worst", ">8.3", ">16.7", "tasks>50", "forced", "forced ms", "paints", "ms in all"].map((head) => head.padStart(10)).join("")}`);
try {
  for (const slow of slows) {
    for (const [phone, parts] of [[false, WINDOW], [true, PHONE]]) {
      const wanted = Object.entries(parts).filter(([name]) => !only || only.some((one) => name.startsWith(one)));
      if (!wanted.length) continue;
      const page = await context(browser, phone);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: slow });
      for (const [name, act] of wanted) {
        const runs = [];
        // The first loads what it opens.
        await act(page);
        for (let run = 0; run < RUNS; run += 1) {
          await page.waitForTimeout(500);
          await browser.startTracing(page, { categories: flag("trace") ? [...CATEGORIES, ...REASONS] : CATEGORIES });
          await page.evaluate(() => void performance.mark("from"));
          await act(page);
          await page.evaluate(() => void performance.mark("to"));
          const trace = await browser.stopTracing();
          if (flag("trace")) writeFileSync(`${flag("trace")}.${name.replace(/\W+/g, "-")}.json`, trace);
          runs.push(framesOf(trace));
        }
        const row = runs.map(({ frames, forced, forcedMs, paints }) => {
          const ms = frames.map((frame) => frame.ms).sort((a, b) => a - b);
          return [ms.length, of(ms, 0.5), of(ms, 0.95), ms.at(-1), ms.filter((one) => one > FAST).length, ms.filter((one) => one > USUAL).length, frames.filter(({ long }) => long > 50).length, forced, forcedMs, paints, ms.reduce((a, b) => a + b, 0)];
        });
        const numbers = row[0].map((_, at) => Math.round(middle(row.map((one) => one[at])) * 10) / 10);
        table[`${name} ${slow}x`] = numbers;
        console.log(`${`${name} ${slow}x`.padEnd(26)}${numbers.map((one) => String(one).padStart(10)).join("")}`);
        if (process.argv.includes("--why")) console.log(`    ${Object.entries(runs[0].parts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([what, ms]) => `${what} ${Math.round(ms)}`).join(", ")}, and ${runs[0].styled} elements styled`); // prettier-ignore
      }
      await page.context().close();
    }
  }
} finally {
  await browser.close();
  server?.close();
}
if (flag("json")) writeFileSync(flag("json"), JSON.stringify(table, null, 2));
