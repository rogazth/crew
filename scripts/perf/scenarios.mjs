// The scenarios of the perf suite. Each takes a context (the launched app, the
// profile's manifest, a connection to crewd, options) and returns plain JSON.
// Every number that varies comes with its spread: see `stats` in lib.mjs.
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import {
  MOD, RAIL, composer, connectDaemon, crewdPid, heap, launch, measure, metrics, metricDelta, profiled, psOf, quit, railMark, reload, reset, reactCount, settle, sessionTab, sleep, stats, armVisible, collect,
} from "./lib.mjs";

const RAW = (ctx, name) => join(ctx.raw, name);

// ---------- helpers ----------

const heavy = (m, key) => m.heavy.find((w) => w.key === key);
/** Claude chats of a workspace that run in the main folder (a fake claude can take their turns), smallest first. */
const chatsOf = (m, key) => m.bySize[key].filter((s) => s.provider === "claude" && !s.tree && s.kind !== "child");

async function startTurn(ctx, sessionId, workspaceKey, text) {
  const ws = heavy(ctx.manifest, workspaceKey);
  return ctx.d.rpc("turn_start", { sessionId, cwd: ws.path, text, nonce: `perf-${Math.random().toString(36).slice(2)}` });
}
const streamText = (seconds, wps = 25, toolEvery = 2) => `perfstream ${seconds} ${wps} ${toolEvery}`;

async function goTo(ctx, name) {
  await railMark(ctx, name).click();
}

/** Clicks "Earlier messages" until the visible chat holds `target` blocks or has no more. Returns how many it holds. */
async function loadEarlier(ctx, target, perClick) {
  const count = () => ctx.page.evaluate(() => [...document.querySelectorAll("[data-message]")].filter((el) => el.checkVisibility()).length);
  for (let i = 0; i < 200; i++) {
    const have = await count();
    if (have >= target) return have;
    const button = ctx.page.locator("button:visible", { hasText: "Earlier messages" }).first();
    // The button appears once the first page has landed: give it a moment before calling the thread complete.
    const found = await button.waitFor({ state: "visible", timeout: 2500 }).then(() => true, () => false);
    if (!found) return have;
    if (perClick) perClick.push(await measure(ctx, () => button.click(), { quiet: 250, max: 30_000 }));
    else {
      await button.click();
      await sleep(120);
    }
  }
  return count();
}

const pick = (list, p) => list[Math.min(list.length - 1, Math.floor(list.length * p))];
const summarize = (samples, keys) => Object.fromEntries(keys.map((k) => [k, stats(samples.map((s) => (k.includes(".") ? k.split(".").reduce((o, x) => o?.[x], s) : s[k])))]));
const SUMMARY_KEYS = ["seen", "inputToSettled", "event", "longTasks", "longTaskMs", "longestTask", "dropped", "worstFrame", "commits", "main.script", "main.layout", "main.style", "main.task", "ws.out", "ws.inResp", "ws.inEvt", "ws.inBytes", "crewdCpuMs", "loafStyleLayoutMs"];

/** Components summed over samples, by renders, with per-sample means. */
function census(samples, top = 25) {
  const all = new Map();
  for (const s of samples)
    for (const c of s.components ?? []) {
      const row = all.get(c.name) ?? { render: 0, mount: 0, self: 0, origin: 0, wasted: 0 };
      for (const k of Object.keys(row)) row[k] += c[k];
      all.set(c.name, row);
    }
  const n = samples.length || 1;
  const rows = [...all.entries()].map(([name, r]) => ({ name, render: r.render / n, mount: r.mount / n, selfMs: Math.round((r.self / n) * 10) / 10, origin: r.origin / n, wasted: r.wasted / n }));
  return {
    renderedPer: stats(samples.map((s) => s.rendered)),
    mountedPer: stats(samples.map((s) => s.mounted)),
    byRenders: rows.sort((a, b) => b.render - a.render).slice(0, top),
    bySelf: [...rows].sort((a, b) => b.selfMs - a.selfMs).slice(0, top),
    byWasted: [...rows].sort((a, b) => b.wasted - a.wasted).slice(0, 15),
  };
}

// ---------- 5. switching workspaces ----------

export async function switchScenario(ctx) {
  const { manifest } = ctx;
  const names = ["crew", "cuddles", "KnowHub V2"];
  const keys = ["crew", "cuddles", "knowhub"];
  const cycles = ctx.opts.cycles;
  const out = { cycles, perTarget: {}, warm: [], cold: [], reactPass: null, profile: null };
  const show = (key) => `form[data-session="${heavy(manifest, key).openTabs[0]}"]`;
  const to = async (i, react = false, watch = true) => {
    // The frame-by-frame watch for the target's chat costs a selector query a frame: left out of the CPU profile.
    const m = await measure(ctx, () => goTo(ctx, names[i]), { ...(watch ? { show: show(keys[i]) } : {}), react, quiet: 500, max: 30_000 });
    m.target = names[i];
    return m;
  };
  // Cold: each run is a fresh window on a warm daemon, the first visit to each workspace.
  for (let r = 0; r < ctx.opts.coldRuns; r++) {
    await reload(ctx);
    await settle(ctx, { quiet: 1200, max: 30_000 });
    for (const i of [1, 2]) out.cold.push(await to(i));
    await to(0);
  }
  // Warm: every workspace has been shown; cycle crew > cuddles > knowhub > crew.
  await reload(ctx);
  await settle(ctx, { quiet: 1200, max: 30_000 });
  for (const i of [1, 2, 0]) await to(i); // first visits, not counted
  await sleep(500);
  const before = await heap(ctx);
  for (let c = 0; c < cycles; c++) for (const i of [1, 2, 0]) out.warm.push(await to(i));
  const after = await heap(ctx);
  out.heap = { before, after };
  for (const i of [0, 1, 2]) out.perTarget[names[i]] = summarize(out.warm.filter((s) => s.target === names[i]), SUMMARY_KEYS);
  out.summary = summarize(out.warm, SUMMARY_KEYS);
  out.coldSummary = summarize(out.cold, SUMMARY_KEYS);
  // React census on warm switches (the walk perturbs timing, so these are read for counts, not milliseconds).
  const rs = [];
  for (let c = 0; c < Math.max(3, Math.floor(cycles / 4)); c++) for (const i of [1, 2, 0]) rs.push(await to(i, true));
  out.reactPass = { switches: rs.length, ...census(rs) };
  out.reactPass.commits = stats(rs.map((s) => s.commits));
  out.reactPass.walkMsPerSwitch = stats(rs.map((s) => s.commitWalkMs));
  // A CPU profile over ten switches.
  const [, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-switch.cpuprofile`), async () => {
    for (let c = 0; c < 4; c++) for (const i of [1, 2, 0]) await to(i, false, false);
  });
  out.profile = prof;
  // IPC of one warm switch, by method and event.
  out.traffic = { example: out.warm.slice(-3).map((s) => ({ target: s.target, ...s.ws })) };
  out.samples = out.warm.map(({ components, ...s }) => s);
  return out;
}

// ---------- 7. steady idle ----------

export async function idleScenario(ctx) {
  const { manifest } = ctx;
  const out = { windows: [] };
  await reload(ctx);
  await settle(ctx, { quiet: 1500, max: 40_000 });
  const run = async (label, seconds, react) => {
    const pid = await crewdPid(ctx.profile);
    await reset(ctx);
    await reactCount(ctx, react);
    const m0 = await metrics(ctx.cdp);
    const ps0 = await psOf(pid);
    const app0 = await ctx.app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ type: p.type, cpu: p.cpu.cumulativeCPUUsage })));
    const t0 = Date.now();
    await sleep(seconds * 1000);
    const dt = (Date.now() - t0) / 1000;
    const m1 = await metrics(ctx.cdp);
    const ps1 = await psOf(pid);
    const app1 = await ctx.app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ type: p.type, cpu: p.cpu.cumulativeCPUUsage })));
    await reactCount(ctx, false);
    const c = await collect(ctx, 0, Infinity);
    const delta = metricDelta(m0, m1);
    // cumulativeCPUUsage is CPU-seconds; per type, summed.
    const cpuByType = {};
    app1.forEach((p, i) => (cpuByType[p.type] = (cpuByType[p.type] ?? 0) + (p.cpu - (app0[i]?.cpu ?? 0))));
    out.windows.push({
      label,
      seconds: Math.round(dt),
      commitsPerSec: Math.round((c.commits / dt) * 100) / 100,
      mutationsPerSec: Math.round(c.mutations / dt),
      scriptMsPerSec: Math.round((delta.script / dt) * 10) / 10,
      taskMsPerSec: Math.round((delta.task / dt) * 10) / 10,
      layoutMsPerSec: Math.round((delta.layout / dt) * 10) / 10,
      longTasks: c.longTasks,
      wsEventsPerSec: Math.round((c.ws.inEvt / dt) * 10) / 10,
      wsOutPerSec: Math.round((c.ws.out / dt) * 10) / 10,
      wsEvents: c.ws.events,
      wsMethods: c.ws.methods,
      cpuPercentByType: Object.fromEntries(Object.entries(cpuByType).map(([k, v]) => [k, Math.round((v / dt) * 1000) / 10])),
      crewdCpuPercent: ps0 && ps1 ? Math.round(((ps1.cpuSeconds - ps0.cpuSeconds) / dt) * 1000) / 10 : null,
      timers: c.timers,
      components: c.components.sort((a, b) => b.render - a.render).slice(0, 15),
    });
  };
  for (let i = 0; i < ctx.opts.idleRuns; i++) await run(`idle-quiet-${i + 1}`, ctx.opts.idleSeconds, i === 0);
  // The same with every seeded process of the three heavy workspaces running (a log line a second each).
  for (const w of manifest.heavy) for (const id of w.processes) await ctx.d.rpc("process_start", { workspaceId: w.id, id }).catch(() => {});
  await sleep(2000);
  for (let i = 0; i < ctx.opts.idleRuns; i++) await run(`idle-with-processes-${i + 1}`, ctx.opts.idleSeconds, i === 0);
  const names = ["cuddles", "crew"];
  await goTo(ctx, names[0]);
  await settle(ctx, { quiet: 1500, max: 20_000 });
  await run("idle-cuddles-active", ctx.opts.idleSeconds, true);
  for (const w of manifest.heavy) for (const id of w.processes) await ctx.d.rpc("process_stop", { workspaceId: w.id, id }).catch(() => {});
  return out;
}

// ---------- shared setups ----------

/** The tabs a workspace restores, by session id, the first one active: written through crewd, read by the window on reload. */
async function setTabs(ctx, key, ids) {
  const ws = heavy(ctx.manifest, key);
  // The window saves its own strip as it unloads, and would write over this: leave it first.
  const url = ctx.page.url();
  await ctx.page.goto("about:blank");
  await sleep(800);
  await ctx.d.rpc("active_workspace_set", { id: ws.id });
  await ctx.d.rpc("state_set", {
    key: `tabs:${ws.id}`,
    value: JSON.stringify({ tabs: ids.map((id) => ({ id: `session:${id}`, kind: "session", sessionId: id })), activeId: `session:${ids[0]}` }),
  });
  await ctx.page.goto(url);
  await ctx.page.locator(RAIL).waitFor({ state: "visible", timeout: 90_000 });
}

/** ⌘⇧]: the next tab, wrapping: the strip may hold more tabs than it draws. */
async function stepTab(ctx) {
  await ctx.page.keyboard.press(`${MOD}+Shift+]`);
}

/** The tab strip's session ids, in order. */
const stripIds = (ctx) => ctx.page.evaluate(() => [...document.querySelectorAll('[data-tab-strip] [role="tab"]')].map((t) => t.getAttribute("data-tab-id")));

async function typeText(ctx, text, delay = 60) {
  const field = composer(ctx);
  await field.click();
  await ctx.page.keyboard.type(text, { delay });
}
async function clearComposer(ctx) {
  await ctx.page.keyboard.press(`${MOD}+a`);
  await ctx.page.keyboard.press("Backspace");
}

/** Stats of the key-to-paint latencies the probe took, in ms. */
const keyStats = (samples) => stats(samples.flatMap((s) => s.keys));

/** What a timed window of streaming cost, per second and per streamed word. */
function perSecond(m, seconds, words) {
  return {
    scriptMsPerSec: Math.round((m.main.script / seconds) * 10) / 10,
    layoutStyleMsPerSec: Math.round(((m.main.layout + m.main.style) / seconds) * 10) / 10,
    taskMsPerSec: Math.round((m.main.task / seconds) * 10) / 10,
    commitsPerSec: Math.round((m.commits / seconds) * 10) / 10,
    mutationsPerSec: Math.round(m.mutations / seconds),
    msPerWord: words ? Math.round((m.main.script / words) * 100) / 100 : null,
    wsInEvtPerSec: Math.round((m.ws.inEvt / seconds) * 10) / 10,
    wsKBPerSec: Math.round(m.ws.inBytes / 1024 / seconds),
    crewdCpuPercent: m.crewdCpuMs != null ? Math.round((m.crewdCpuMs / 1000 / seconds) * 1000) / 10 : null,
  };
}

/** Runs `streams` for `seconds` and measures the window; `during` runs inside it (typing, say). */
async function streamWindow(ctx, streams, seconds, { react = false, during } = {}) {
  const wps = 25;
  return measure(
    ctx,
    async () => {
      await Promise.all(streams.map(({ id, ws }) => startTurn(ctx, id, ws, streamText(seconds, wps, 2)).catch((e) => console.error("turn_start", String(e).slice(0, 120)))));
      const t0 = Date.now();
      if (during) await during();
      const left = seconds * 1000 - (Date.now() - t0);
      if (left > 0) await sleep(left);
    },
    { quiet: 1500, max: 25_000, react },
  );
}

/** Sessions among a workspace's open tabs (mounted once visited) that a fake claude can run. */
function tabStreamers(ctx, key, n, skip = 1) {
  const ws = heavy(ctx.manifest, key);
  const ok = new Map(chatsOf(ctx.manifest, key).map((s) => [s.id, s]));
  return ws.openTabs.slice(skip).filter((id) => ok.has(id)).slice(0, n).map((id) => ({ id, ws: key }));
}

// ---------- 1. sessions streaming at once ----------

export async function streamScenario(ctx) {
  const out = { seconds: ctx.opts.streamSeconds, wps: 25, conditions: {} };
  const S = ctx.opts.streamSeconds;
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  // Visit the other workspaces once so their open tabs are mounted, as in a day's use; come back to crew.
  for (const name of ["cuddles", "KnowHub V2", "crew"]) {
    await goTo(ctx, name);
    await settle(ctx, { quiet: 800 });
  }
  const visibleId = heavy(ctx.manifest, "crew").openTabs[0];
  const crewChats = chatsOf(ctx.manifest, "crew");
  const sidebarOnly = crewChats.filter((s) => !heavy(ctx.manifest, "crew").openTabs.includes(s.id)).slice(10, 12).map((s) => ({ id: s.id, ws: "crew" }));
  const otherTabs = [...tabStreamers(ctx, "cuddles", 2, 0), ...tabStreamers(ctx, "knowhub", 2, 0)];
  const visible = chatsOf(ctx.manifest, "crew").some((s) => s.id === visibleId) ? [{ id: visibleId, ws: "crew" }] : [];
  const conditions = {
    "baseline-idle": [],
    "visible-1": visible,
    "hidden-6 (2 sidebar-only, 2+2 other workspaces' tabs)": [...sidebarOnly, ...otherTabs, ...tabStreamers(ctx, "crew", 2)],
    "visible-1 + hidden-6": [...visible, ...sidebarOnly, ...otherTabs, ...tabStreamers(ctx, "crew", 2)],
  };
  for (const [name, streams] of Object.entries(conditions)) {
    const timing = [];
    for (let r = 0; r < ctx.opts.runs; r++) {
      const m = streams.length ? await streamWindow(ctx, streams, S) : await measure(ctx, () => sleep(S * 1000), { quiet: 600 });
      timing.push({ ...perSecond(m, S, streams.length * S * 25), longTasks: m.longTasks, longTaskMs: m.longTaskMs, dropped: m.dropped, loaf: m.loafScripts });
      await sleep(2500);
    }
    const c = streams.length ? await streamWindow(ctx, streams, Math.min(S, 15), { react: true }) : await measure(ctx, () => sleep(15_000), { quiet: 600, react: true });
    out.conditions[name] = {
      streams: streams.length,
      scriptMsPerSec: stats(timing.map((t) => t.scriptMsPerSec)),
      layoutStyleMsPerSec: stats(timing.map((t) => t.layoutStyleMsPerSec)),
      taskMsPerSec: stats(timing.map((t) => t.taskMsPerSec)),
      commitsPerSec: stats(timing.map((t) => t.commitsPerSec)),
      msPerWord: stats(timing.map((t) => t.msPerWord).filter((x) => x != null)),
      mutationsPerSec: stats(timing.map((t) => t.mutationsPerSec)),
      wsInEvtPerSec: stats(timing.map((t) => t.wsInEvtPerSec)),
      wsKBPerSec: stats(timing.map((t) => t.wsKBPerSec)),
      crewdCpuPercent: stats(timing.map((t) => t.crewdCpuPercent).filter((x) => x != null)),
      longTasks: stats(timing.map((t) => t.longTasks)),
      dropped: stats(timing.map((t) => t.dropped)),
      census: census([c], 20),
      eventsByName: c.ws.events,
    };
  }
  return out;
}

// ---------- 2. reading a long transcript ----------

export async function scrollScenario(ctx) {
  const out = { loads: [], scroll: {}, sizes: [] };
  await reload(ctx);
  await goTo(ctx, "cuddles");
  await settle(ctx, { quiet: 1000 });
  const bot = heavy(ctx.manifest, "cuddles").openTabs[0];
  await armVisible(ctx, `form[data-session="${bot}"]`);
  const per = [];
  const targets = [80, 400, 800, 1600];
  for (const t of targets) {
    const have = await loadEarlier(ctx, t, per);
    await sleep(500);
    const h = await heap(ctx);
    out.sizes.push({ blocks: have, ...h });
  }
  out.loads = { perClick: summarize(per, ["inputToSettled", "longTasks", "longTaskMs", "longestTask", "dropped", "main.script", "main.layout", "main.style", "ws.inBytes"]), n: per.length };
  // Scroll through what is loaded: a wheel step every frame or so, top to bottom and back.
  await ctx.page.mouse.move(900, 500);
  for (const dir of [-1, 1]) {
    const runs = [];
    for (let r = 0; r < ctx.opts.runs; r++) {
      runs.push(
        await measure(
          ctx,
          async () => {
            for (let i = 0; i < 60; i++) {
              await ctx.page.mouse.wheel(0, dir * 700);
              await sleep(16);
            }
          },
          { quiet: 400 },
        ),
      );
    }
    out.scroll[dir < 0 ? "up" : "down"] = summarize(runs, ["dropped", "worstFrame", "longTasks", "longTaskMs", "main.script", "main.layout", "main.style", "main.task", "frames"]);
  }
  const [, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-scroll.cpuprofile`), async () => {
    for (let i = 0; i < 60; i++) {
      await ctx.page.mouse.wheel(0, -700);
      await sleep(16);
    }
  });
  out.profile = prof;
  return out;
}

// ---------- 3. typing in the composer ----------

export async function typingScenario(ctx) {
  const out = { conditions: {} };
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  for (const name of ["cuddles", "KnowHub V2", "crew"]) {
    await goTo(ctx, name);
    await settle(ctx, { quiet: 800 });
  }
  const id = heavy(ctx.manifest, "crew").openTabs[0];
  const text = "How does the sidebar decide which session to show first?";
  const hidden = [...tabStreamers(ctx, "cuddles", 2, 0), ...tabStreamers(ctx, "knowhub", 2, 0), ...tabStreamers(ctx, "crew", 2)];
  const same = chatsOf(ctx.manifest, "crew").some((s) => s.id === id) ? [{ id, ws: "crew" }] : [];
  const conds = { quiet: [], "streaming in 6 hidden": hidden, "streaming in this chat": same, "streaming everywhere": [...hidden, ...same] };
  for (const [name, streams] of Object.entries(conds)) {
    const runs = [];
    for (let r = 0; r < ctx.opts.runs; r++) {
      const m = await streamWindow(ctx, streams, 14, { during: async () => { await sleep(1500); await typeText(ctx, text, 70); } });
      runs.push(m);
      await clearComposer(ctx);
      await sleep(2000);
    }
    out.conditions[name] = {
      keyToPaintMs: keyStats(runs),
      keysPerRun: runs[0].keys.length,
      slowEvents: stats(runs.map((m) => m.event)),
      longTasks: stats(runs.map((m) => m.longTasks)),
      dropped: stats(runs.map((m) => m.dropped)),
      perRun: runs.map((m) => stats(m.keys)),
    };
  }
  return out;
}

// ---------- 4. inside a workspace: tabs, panels ----------

export async function tabsScenario(ctx) {
  const out = { tabSwitch: {}, panels: {} };
  const crew = heavy(ctx.manifest, "crew");
  await setTabs(ctx, "crew", crew.openTabs);
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  const ids = crew.openTabs;
  const cold = [];
  const warm = [];
  const order = ids.slice(1).concat(ids[0]);
  for (const id of order.slice(0, -1)) cold.push(await measure(ctx, () => stepTab(ctx), { show: `form[data-session="${id}"]`, quiet: 500 }));
  await stepTab(ctx);
  await settle(ctx, { quiet: 600 });
  for (let r = 0; r < ctx.opts.cycles; r++)
    for (const id of order) warm.push(await measure(ctx, () => stepTab(ctx), { show: `form[data-session="${id}"]`, quiet: 500 }));
  out.tabSwitch = { tabs: ids.length, cold: summarize(cold, SUMMARY_KEYS), warm: summarize(warm, SUMMARY_KEYS) };
  const rs = [];
  for (let r = 0; r < 3; r++) for (const id of order) rs.push(await measure(ctx, () => stepTab(ctx), { show: `form[data-session="${id}"]`, quiet: 500, react: true }));
  out.tabSwitch.census = census(rs, 20);
  // Panels: whatever toggles the explorer, and the sidebar.
  const toggles = [
    ["sidebar toggle", ctx.page.locator('button[aria-label*="idebar"]').first()],
    ["explorer toggle", ctx.page.locator('button[aria-label*="xplorer"], button[aria-label*="Files"]').first()],
  ];
  for (const [name, button] of toggles) {
    if ((await button.count()) === 0) {
      out.panels[name] = "no such button";
      continue;
    }
    const runs = [];
    for (let r = 0; r < 6; r++) runs.push(await measure(ctx, () => button.click(), { quiet: 500 }));
    out.panels[name] = summarize(runs, ["inputToSettled", "event", "longTaskMs", "dropped", "main.script", "main.layout", "main.style", "commits"]);
  }
  return out;
}

// ---------- A1. the cost of panes kept mounted: 5, 20, 50 visited chats ----------

/** Opens `n` chats of crew as tabs, visits every one (so each is drawn and stays mounted), and ends on the first. */
async function mountChats(ctx, n, visits) {
  const crew = heavy(ctx.manifest, "crew");
  const pool = chatsOf(ctx.manifest, "crew").filter((s) => s.blocks >= 40 && s.blocks <= 400).map((s) => s.id);
  const ids = [crew.openTabs[0], ...pool.filter((id) => id !== crew.openTabs[0])].slice(0, n);
  await setTabs(ctx, "crew", ids);
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  for (const id of ids.slice(1)) {
    visits.push(await measure(ctx, () => stepTab(ctx), { show: `form[data-session="${id}"]`, quiet: 400 }));
  }
  await stepTab(ctx);
  await settle(ctx, { quiet: 800 });
  return ids;
}

export async function hiddenScenario(ctx) {
  const out = { curve: {} };
  for (const n of ctx.opts.hiddenSizes ?? [5, 20, 50]) {
    const visits = [];
    const ids = await mountChats(ctx, n, visits);
    const mounted = await ctx.page.evaluate(() => document.querySelectorAll("form[data-session]").length);
    const h = await heap(ctx);
    const text = "Summarize what changed in the sidebar since yesterday";
    const streams = ids.slice(1, 5).map((id) => ({ id, ws: "crew" }));
    const row = { tabs: n, mountedComposers: mounted, firstVisit: summarize(visits, ["seen", "inputToSettled", "longTaskMs", "main.script", "ws.inBytes"]), heap: h };
    // Quiet, then streaming into four hidden chats, typing in the visible one.
    for (const [label, s] of [["quiet", []], ["hidden-4 streaming", streams]]) {
      const runs = [];
      for (let r = 0; r < ctx.opts.runs; r++) {
        const m = await streamWindow(ctx, s, 14, { during: async () => { await sleep(1500); await typeText(ctx, text, 70); } });
        runs.push(m);
        await clearComposer(ctx);
        await sleep(1500);
      }
      row[label] = {
        scriptMsPerSec: stats(runs.map((m) => Math.round((m.main.script / 14) * 10) / 10)),
        layoutStyleMsPerSec: stats(runs.map((m) => Math.round(((m.main.layout + m.main.style) / 14) * 10) / 10)),
        commitsPerSec: stats(runs.map((m) => Math.round((m.commits / 14) * 10) / 10)),
        keyToPaintMs: keyStats(runs),
        longTasks: stats(runs.map((m) => m.longTasks)),
        crewdCpuMs: stats(runs.map((m) => m.crewdCpuMs).filter((x) => x != null)),
      };
    }
    // Does a hidden chat commit? Census with only hidden chats streaming and nothing typed.
    const c = await streamWindow(ctx, streams, 12, { react: true });
    row.census = census([c], 25);
    row.censusVisibleRowsRenders = (c.components.find((x) => x.name === "Rows") ?? {}).render ?? 0;
    out.curve[n] = row;
  }
  return out;
}

// ---------- A3. a burst into a thread that is already long ----------

export async function burstScenario(ctx) {
  const out = { bySize: {} };
  await reload(ctx);
  await goTo(ctx, "cuddles");
  await settle(ctx, { quiet: 1000 });
  const bot = heavy(ctx.manifest, "cuddles").openTabs[0];
  const target = { id: bot, ws: "cuddles" };
  const S = 15;
  const burst = async (label, react = false) => {
    const runs = [];
    for (let r = 0; r < (react ? 1 : ctx.opts.runs); r++) {
      const wps = 100;
      const m = await measure(
        ctx,
        async () => {
          await startTurn(ctx, bot, "cuddles", streamText(S, wps, 3));
          await sleep(S * 1000);
        },
        { quiet: 1500, max: 25_000, react },
      );
      runs.push(m);
      await sleep(2500);
    }
    return runs;
  };
  for (const size of [80, 1500, 4000]) {
    const have = await loadEarlier(ctx, size, null);
    await sleep(600);
    const runs = await burst();
    out.bySize[have] = {
      loadedBlocks: have,
      scriptMsPerSec: stats(runs.map((m) => Math.round((m.main.script / S) * 10) / 10)),
      layoutStyleMsPerSec: stats(runs.map((m) => Math.round(((m.main.layout + m.main.style) / S) * 10) / 10)),
      longTasks: stats(runs.map((m) => m.longTasks)),
      longestTask: stats(runs.map((m) => m.longestTask)),
      longTaskMs: stats(runs.map((m) => m.longTaskMs)),
      dropped: stats(runs.map((m) => m.dropped)),
      commitsPerSec: stats(runs.map((m) => Math.round((m.commits / S) * 10) / 10)),
      mutationsPerSec: stats(runs.map((m) => Math.round(m.mutations / S))),
      loaf: runs[0].loafScripts,
    };
  }
  // Same transcript, out of sight: the crew workspace on screen, the bot mounted behind it.
  await goTo(ctx, "crew");
  await settle(ctx, { quiet: 800 });
  const hidden = await burst();
  out.hiddenAt4000 = {
    scriptMsPerSec: stats(hidden.map((m) => Math.round((m.main.script / S) * 10) / 10)),
    layoutStyleMsPerSec: stats(hidden.map((m) => Math.round(((m.main.layout + m.main.style) / S) * 10) / 10)),
    longTasks: stats(hidden.map((m) => m.longTasks)),
    commitsPerSec: stats(hidden.map((m) => Math.round((m.commits / S) * 10) / 10)),
  };
  const c = (await burst(true))[0];
  out.hiddenCensus = census([c], 20);
  const [, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-burst-hidden.cpuprofile`), async () => { await burst(); });
  out.hiddenProfile = prof;
  return out;
}

// ---------- A4. reconnects, suspended renderer, hidden window ----------

export async function lifecycleScenario(ctx) {
  const out = {};
  const visits = [];
  const ids = await mountChats(ctx, 30, visits);
  const streams = ids.slice(1, 5).map((id) => ({ id, ws: "crew" }));
  const loaded = await ctx.page.evaluate(() => window.__crewPerf?.stats());
  out.threadsLoaded = loaded;
  // (a) crewd restarts under 30 loaded threads. The app answers a new daemon by reloading the window, so what
  // is timed is that: from the kill to a settled window, and what the reloaded window cost to start.
  const oldPid = await crewdPid(ctx.profile);
  const t0 = Date.now();
  process.kill(oldPid, "SIGKILL");
  for (;;) {
    await sleep(250);
    const pid = await crewdPid(ctx.profile);
    if (pid && pid !== oldPid) break;
    if (Date.now() - t0 > 40_000) throw new Error("crewd did not come back");
  }
  const newDaemonAt = Date.now() - t0;
  ctx.crewd = await crewdPid(ctx.profile);
  await sleep(1500);
  await ctx.page.locator(RAIL).waitFor({ state: "visible", timeout: 60_000 });
  await settle(ctx, { quiet: 1500, max: 40_000 });
  const reloaded = await collect(ctx, 0, Infinity);
  out.crewdRestart = {
    killToNewDaemonMs: newDaemonAt,
    killToSettledMs: Date.now() - t0,
    windowReloaded: await ctx.page.evaluate(() => performance.now() < 60_000),
    sinceReload: { longTasks: reloaded.longTasks, longTaskMs: reloaded.longTaskMs, longestTask: reloaded.longestTask, commits: reloaded.commits, ws: { out: reloaded.ws.out, inBytes: reloaded.ws.inBytes } },
    threadsAfter: await ctx.page.evaluate(() => window.__crewPerf?.stats()),
  };
  // (b) the renderer is suspended 30 s while four chats stream.
  ctx.d.close();
  await sleep(1500);
  ctx.d = await connectDaemon(ctx.profile);
  const renderer = await ctx.app.evaluate(({ app }) => app.getAppMetrics().find((p) => p.type === "Tab")?.pid);
  await measure(ctx, async () => {}, { quiet: 300 });
  const suspend = await measure(
    ctx,
    async () => {
      await Promise.all(streams.map((s) => startTurn(ctx, s.id, s.ws, streamText(25, 25, 2)).catch(() => {})));
      await sleep(2000);
      process.kill(renderer, "SIGSTOP");
      await sleep(Number(ctx.opts.suspendSeconds ?? 30) * 1000);
      process.kill(renderer, "SIGCONT");
    },
    { quiet: 2000, max: 60_000, react: true },
  );
  out.suspendedRenderer = { seconds: Number(ctx.opts.suspendSeconds ?? 30), inputToSettled: suspend.inputToSettled, longTasks: suspend.longTasks, longTaskMs: suspend.longTaskMs, longestTask: suspend.longestTask, worstFrame: suspend.worstFrame, commits: suspend.commits, rendered: suspend.rendered, wsInEvt: suspend.ws.inEvt, wsInBytes: suspend.ws.inBytes };
  // (c) a hidden window with streaming, then shown.
  await sleep(2000);
  await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await Promise.all(streams.map((s) => startTurn(ctx, s.id, s.ws, streamText(20, 25, 2)).catch(() => {})));
  await sleep(15_000);
  const shown = await measure(ctx, () => ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive()), { quiet: 1200, max: 30_000, react: true });
  out.hiddenThenShown = { hiddenSeconds: 15, inputToSettled: shown.inputToSettled, longTasks: shown.longTasks, longTaskMs: shown.longTaskMs, longestTask: shown.longestTask, worstFrame: shown.worstFrame, commits: shown.commits, rendered: shown.rendered, firstFrameWorst: shown.worstFrame };
  return out;
}

// ---------- A5. the biggest tool output (1.29 MB) ----------

export async function hugeScenario(ctx) {
  const out = {};
  const huge = ctx.manifest.hugeTool;
  await setTabs(ctx, "crew", [huge.sessionId]);
  await reload(ctx);
  await settle(ctx, { quiet: 1500 });
  const [open, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-huge.cpuprofile`), async () => {
    const per = [];
    const total = chatsOf(ctx.manifest, "crew").find((s) => s.id === huge.sessionId)?.blocks ?? 800;
    // Loads earlier pages until the 1.29 MB block, at position 101, is in the thread.
    await loadEarlier(ctx, total - 90, per);
    return per;
  });
  out.loadsToReachIt = { pages: open.length, perPage: summarize(open, ["inputToSettled", "longTasks", "longTaskMs", "longestTask", "dropped", "main.script", "main.layout", "main.style", "ws.inBytes"]), biggestResponse: open.flatMap((m) => m.ws.biggest).sort((a, b) => b.bytes - a.bytes)[0] ?? null };
  out.profile = prof;
  const row = ctx.page.locator("[data-message]:visible, [data-tool]:visible", { hasText: "npm test" }).first();
  const expand = await measure(ctx, async () => { if ((await row.count()) > 0) await row.click().catch(() => {}); }, { quiet: 800, max: 30_000, react: true });
  out.expandOrScrollToIt = { found: (await row.count()) > 0, inputToSettled: expand.inputToSettled, longTasks: expand.longTasks, longTaskMs: expand.longTaskMs, longestTask: expand.longestTask, script: expand.main.script, layout: expand.main.layout, style: expand.main.style, top: census([expand], 8).bySelf };
  out.heap = await heap(ctx);
  return out;
}

// ---------- A6. dozens of sessions finishing together ----------

export async function stormScenario(ctx) {
  const out = {};
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  const crew = heavy(ctx.manifest, "crew");
  const pool = chatsOf(ctx.manifest, "crew").filter((s) => !crew.openTabs.includes(s.id)).slice(0, ctx.opts.stormSessions ?? 40);
  const streams = pool.map((s) => ({ id: s.id, ws: "crew" }));
  const run = async (react) =>
    measure(
      ctx,
      async () => {
        await Promise.all(streams.map((s) => startTurn(ctx, s.id, s.ws, streamText(4, 15, 1)).catch(() => {})));
        await sleep(9000);
      },
      { quiet: 1500, max: 30_000, react },
    );
  const timing = [];
  for (let r = 0; r < ctx.opts.runs; r++) {
    timing.push(await run(false));
    await sleep(3000);
  }
  out.sessions = streams.length;
  out.summary = summarize(timing, ["inputToSettled", "longTasks", "longTaskMs", "longestTask", "dropped", "worstFrame", "commits", "main.script", "main.layout", "main.style", "ws.inEvt", "ws.inBytes", "crewdCpuMs", "mutations"]);
  const c = await run(true);
  out.census = census([c], 30);
  out.eventsByName = c.ws.events;
  const [, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-storm.cpuprofile`), async () => { await run(false); });
  out.profile = prof;
  return out;
}

// ---------- 6. a long day, compressed ----------

export async function longrunScenario(ctx) {
  const out = { minutes: ctx.opts.minutes, series: [], actions: {} };
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  const names = ["crew", "cuddles", "KnowHub V2", "furryapp", "crew"];
  const keys = ["crew", "cuddles", "knowhub"];
  const pid = () => ctx.crewd;
  const snapshot = async (label) => {
    const h = await heap(ctx);
    const before = await metrics(ctx.cdp);
    await reset(ctx);
    await sleep(5000);
    const after = await metrics(ctx.cdp);
    const c = await collect(ctx, 0, Infinity);
    const ps = await psOf(await crewdPid(ctx.profile));
    const mounted = await ctx.page.evaluate(() => document.querySelectorAll("form[data-session]").length);
    out.series.push({ t: Math.round((Date.now() - start) / 1000), label, ...h, mountedComposers: mounted, commitsPerSec: c.commits / 5, scriptMsPerSec: metricDelta(before, after).script / 5, mutationsPerSec: c.mutations / 5, crewdRssMb: ps?.rssMb ?? null, jsTimers: c.timers.length });
  };
  const start = Date.now();
  const end = start + ctx.opts.minutes * 60_000;
  let next = 0;
  let step = 0;
  await snapshot("start");
  const rows = await ctx.page.evaluate(() => [...document.querySelectorAll("[data-sidebar-panel] button[data-session]")].map((b) => b.getAttribute("data-session")));
  const count = (k) => (out.actions[k] = (out.actions[k] ?? 0) + 1);
  const rng = (() => { let s = 12345; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); })();
  while (Date.now() < end) {
    const roll = rng();
    try {
      if (roll < 0.3) {
        count("switch-workspace");
        await goTo(ctx, names[step++ % names.length]);
      } else if (roll < 0.55) {
        count("open-session-from-sidebar");
        const sidebar = await ctx.page.evaluate(() => [...document.querySelectorAll("[data-sidebar-panel] button[data-session]")].map((b) => b.getAttribute("data-session")));
        const id = sidebar[Math.floor(rng() * sidebar.length)];
        if (id) await ctx.page.locator(`[data-sidebar-panel] button[data-session="${id}"]`).first().click({ timeout: 3000 }).catch(() => {});
      } else if (roll < 0.7) {
        count("type");
        await typeText(ctx, "Where is the retry logic for failed turns?", 40).catch(() => {});
        await clearComposer(ctx).catch(() => {});
      } else if (roll < 0.9) {
        count("stream");
        const k = keys[Math.floor(rng() * keys.length)];
        const pool = chatsOf(ctx.manifest, k);
        const s = pool[Math.floor(rng() * pool.length)];
        await startTurn(ctx, s.id, k, streamText(8, 25, 2)).catch(() => {});
      } else {
        count("load-earlier");
        const b = ctx.page.locator("button:visible", { hasText: "Earlier messages" }).first();
        if ((await b.count()) > 0) await b.click().catch(() => {});
      }
    } catch (e) {
      count("error");
    }
    await sleep(2500 + Math.floor(rng() * 3000));
    if (Date.now() - start >= next) {
      await snapshot(`t+${Math.round((Date.now() - start) / 60000)}min`);
      next += 60_000;
    }
  }
  await snapshot("end");
  const slope = (key) => {
    const s = out.series;
    if (s.length < 2) return 0;
    const n = s.length;
    const xs = s.map((p) => p.t / 60);
    const ys = s.map((p) => (key.includes(".") ? key.split(".").reduce((o, k) => o?.[k], p) : p[key]));
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    return Math.round((xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0)) * 100) / 100;
  };
  out.slopePerMinute = Object.fromEntries(["heapMb", "nodes", "listeners", "mountedComposers", "commitsPerSec", "scriptMsPerSec", "crewdRssMb", "app.threads", "app.blocks", "app.listeners"].map((k) => [k, slope(k)]));
  return out;
}

// ---------- 7b. idle on one busy workspace: what keeps the GPU and the main thread awake ----------

export async function idleWorkspaceScenario(ctx) {
  const { manifest } = ctx;
  const out = { cases: {} };
  const animations = () =>
    ctx.page.evaluate(() => {
      const all = document.getAnimations();
      const by = new Map();
      for (const a of all) {
        const el = a.effect?.target;
        const key = `${a.constructor.name}:${a.animationName || a.transitionProperty || "?"} on ${el?.tagName?.toLowerCase() ?? "?"}.${String(el?.className ?? "").toString().split(" ").slice(0, 3).join(".")}`;
        const row = by.get(key) ?? { n: 0, running: 0 };
        row.n++;
        if (a.playState === "running") row.running++;
        by.set(key, row);
      }
      return { total: all.length, running: all.filter((a) => a.playState === "running").length, top: [...by.entries()].sort((a, b) => b[1].running - a[1].running).slice(0, 8) };
    });
  const window = async (label, seconds) => {
    const pid = await crewdPid(ctx.profile);
    await reset(ctx);
    const m0 = await metrics(ctx.cdp);
    const app0 = await ctx.app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ type: p.type, cpu: p.cpu.cumulativeCPUUsage })));
    const [, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-idle-${label}.cpuprofile`), () => sleep(seconds * 1000));
    const m1 = await metrics(ctx.cdp);
    const app1 = await ctx.app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ type: p.type, cpu: p.cpu.cumulativeCPUUsage })));
    const c = await collect(ctx, 0, Infinity);
    const cpu = {};
    app1.forEach((p, i) => (cpu[p.type] = (cpu[p.type] ?? 0) + (p.cpu - (app0[i]?.cpu ?? 0))));
    const d = metricDelta(m0, m1);
    out.cases[label] = {
      scriptMsPerSec: Math.round((d.script / seconds) * 10) / 10,
      taskMsPerSec: Math.round((d.task / seconds) * 10) / 10,
      commitsPerSec: c.commits / seconds,
      framesPerSec: Math.round(c.frames / seconds),
      cpuPercentByType: Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, Math.round((v / seconds) * 1000) / 10])),
      animations: await animations(),
      profileTop: prof.topFunctions.slice(0, 8),
    };
  };
  for (const [name, key] of [["crew", "crew"], ["cuddles", "cuddles"], ["KnowHub V2", "knowhub"]]) {
    await goTo(ctx, name);
    await settle(ctx, { quiet: 1500, max: 20_000 });
    await window(`${key}-no-processes`, 12);
    const w = heavy(manifest, key);
    for (const id of w.processes) await ctx.d.rpc("process_start", { workspaceId: w.id, id }).catch(() => {});
    await sleep(2500);
    await window(`${key}-processes-running`, 12);
    for (const id of w.processes) await ctx.d.rpc("process_stop", { workspaceId: w.id, id }).catch(() => {});
    await sleep(1500);
  }
  return out;
}

// ---------- 5b. switching under the load of a real day ----------

/** Switch cycles with long threads loaded and agents streaming behind the window. */
export async function switchLoadScenario(ctx) {
  const out = { bySize: {}, underStreaming: null };
  const names = ["crew", "cuddles", "KnowHub V2"];
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  for (const n of [...names].reverse()) {
    await goTo(ctx, n);
    await settle(ctx, { quiet: 800 });
  }
  const bot = heavy(ctx.manifest, "cuddles").openTabs[0];
  const botShow = `form[data-session="${bot}"]`;
  const swing = async (react) => {
    const runs = [];
    for (let c = 0; c < Math.max(4, Math.floor(ctx.opts.cycles / 2)); c++) {
      await goTo(ctx, "crew");
      await settle(ctx, { quiet: 600 });
      runs.push(await measure(ctx, () => goTo(ctx, "cuddles"), { show: botShow, quiet: 600, max: 30_000, react }));
    }
    return runs;
  };
  // 1. By how much of the bot's transcript is loaded (the user has read back through it).
  await goTo(ctx, "cuddles");
  await settle(ctx, { quiet: 600 });
  for (const target of [80, 400, 800, 1600]) {
    const have = await loadEarlier(ctx, target, null);
    await sleep(500);
    const runs = await swing(false);
    out.bySize[have] = { loadedMessages: have, ...summarize(runs, ["seen", "inputToSettled", "longTasks", "longTaskMs", "longestTask", "dropped", "worstFrame", "main.script", "main.layout", "main.style", "main.task", "commits"]) };
  }
  // 2. With 6 agents streaming in other chats the whole time.
  const hidden = [...tabStreamers(ctx, "crew", 2), ...tabStreamers(ctx, "knowhub", 2, 0), ...chatsOf(ctx.manifest, "crew").slice(20, 22).map((s) => ({ id: s.id, ws: "crew" }))];
  for (const s of hidden) await startTurn(ctx, s.id, s.ws, streamText(150, 25, 2)).catch(() => {});
  await sleep(2000);
  const under = await swing(false);
  out.underStreaming = { streams: hidden.length, loadedMessages: out.bySize ? Object.keys(out.bySize).at(-1) : null, ...summarize(under, ["seen", "inputToSettled", "longTasks", "longTaskMs", "longestTask", "dropped", "worstFrame", "main.script", "main.layout", "main.style", "main.task", "commits", "ws.inEvt"]) };
  const rs = await swing(true);
  out.underStreaming.census = census(rs, 20);
  const [, prof] = await profiled(ctx, RAW(ctx, `${ctx.tag}-switchload.cpuprofile`), async () => { await swing(false); });
  out.profile = prof;
  return out;
}

// ---------- 1b. agents "working" with almost no output: the cost of the indicators alone ----------

export async function workingScenario(ctx) {
  const out = { cases: {} };
  await reload(ctx);
  await settle(ctx, { quiet: 1200 });
  const crewTabs = heavy(ctx.manifest, "crew").openTabs;
  const claude = new Set(chatsOf(ctx.manifest, "crew").map((s) => s.id));
  const mine = crewTabs.filter((id) => claude.has(id));
  const visible = mine[0] ? [{ id: mine[0], ws: "crew" }] : [];
  const sidebar = chatsOf(ctx.manifest, "crew").filter((s) => !crewTabs.includes(s.id)).slice(0, 6).map((s) => ({ id: s.id, ws: "crew" }));
  const hiddenTabs = mine.slice(1, 3).map((id) => ({ id, ws: "crew" }));
  // Make the other tabs drawn so they are mounted behind the visible one.
  for (let i = 0; i < crewTabs.length; i++) {
    await ctx.page.keyboard.press(`${MOD}+Shift+]`);
    await sleep(500);
  }
  await settle(ctx, { quiet: 800 });
  const animations = () => ctx.page.evaluate(() => ({ total: document.getAnimations().length, running: document.getAnimations().filter((a) => a.playState === "running").length }));
  const conds = { idle: [], "visible chat working": visible, "2 hidden tabs working": hiddenTabs, "6 sidebar sessions working": sidebar, "visible + 2 hidden + 6 sidebar": [...visible, ...hiddenTabs, ...sidebar] };
  const S = 20;
  for (const [name, streams] of Object.entries(conds)) {
    // One word a second, a tool call every ten: working, with next to nothing to draw.
    await Promise.all(streams.map((s) => startTurn(ctx, s.id, s.ws, `perfstream ${S + 8} 1 10`).catch(() => {})));
    await sleep(3000);
    await reset(ctx);
    const m0 = await metrics(ctx.cdp);
    const app0 = await ctx.app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ type: p.type, cpu: p.cpu.cumulativeCPUUsage })));
    await sleep(S * 1000);
    const m1 = await metrics(ctx.cdp);
    const app1 = await ctx.app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ type: p.type, cpu: p.cpu.cumulativeCPUUsage })));
    const c = await collect(ctx, 0, Infinity);
    const cpu = {};
    app1.forEach((p, i) => (cpu[p.type] = (cpu[p.type] ?? 0) + (p.cpu - (app0[i]?.cpu ?? 0))));
    const d = metricDelta(m0, m1);
    out.cases[name] = {
      working: streams.length,
      scriptMsPerSec: Math.round((d.script / S) * 10) / 10,
      taskMsPerSec: Math.round((d.task / S) * 10) / 10,
      commitsPerSec: Math.round((c.commits / S) * 10) / 10,
      mutationsPerSec: Math.round(c.mutations / S),
      framesPerSec: Math.round(c.frames / S),
      cpuPercentByType: Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, Math.round((v / S) * 1000) / 10])),
      animations: await animations(),
      timers: c.timers.slice(0, 5),
    };
    await sleep(9000);
  }
  return out;
}

// ---------- A3b. the same burst, into a thread full of subagent calls and their reports ----------

export async function burstAgentsScenario(ctx) {
  const out = {};
  await reload(ctx);
  await goTo(ctx, "cuddles");
  await settle(ctx, { quiet: 1000 });
  const bot = heavy(ctx.manifest, "cuddles").openTabs[0];
  const S = 15;
  const have = await loadEarlier(ctx, 400, null);
  for (const agents of [0, 150]) {
    if (agents) await ctx.page.evaluate(([id, n]) => window.__crewPerf.agentTurns(id, n), [bot, agents]);
    await sleep(800);
    const runs = [];
    for (let r = 0; r < ctx.opts.runs; r++) {
      runs.push(await measure(ctx, async () => { await startTurn(ctx, bot, "cuddles", streamText(S, 100, 3)); await sleep(S * 1000); }, { quiet: 1500, max: 25_000 }));
      await sleep(2500);
    }
    out[`${agents} agents over ${have} blocks`] = {
      scriptMsPerSec: stats(runs.map((m) => Math.round((m.main.script / S) * 10) / 10)),
      layoutStyleMsPerSec: stats(runs.map((m) => Math.round(((m.main.layout + m.main.style) / S) * 10) / 10)),
      longTasks: stats(runs.map((m) => m.longTasks)),
      longestTask: stats(runs.map((m) => m.longestTask)),
      commitsPerSec: stats(runs.map((m) => Math.round((m.commits / S) * 10) / 10)),
    };
  }
  return out;
}
