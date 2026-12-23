// The gate every round must pass. `node tools/check.mjs [regex]` (regex filters screen names). Exit 1 on any FAIL.
// Screens are discovered from the page itself (settings sidebar, workspace dialog nav, places, every [data-pop] trigger).
// Checks per screen: page/console errors, clipped text, things outside their popover/dialog/window, subtitles (BRIEF rule 1),
// popovers that don't open or don't close with Escape. Report only: hover shifts (rule 5). Contact sheets: shots/check/<group>.png.
import { launch } from "./browser.mjs";
import fs from "node:fs";
const ROOT = new URL("..", import.meta.url).pathname, OUT = ROOT + "shots/check" + (process.env.SHARD ? "-" + process.env.SHARD : "") + "/", RAW = OUT + "raw/", PAR = +process.env.PAR || 6, W = 1440, H = 900;
const args = process.argv.slice(2), ALL = args.includes("--all"), only = args.find((a) => !a.startsWith("--")) ? new RegExp(args.find((a) => !a.startsWith("--")), "i") : null;
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(RAW, { recursive: true });
const wait = (p, ms = 400) => p.waitForTimeout(ms);

// ---------- in-page audit (serialised into the page, keep it self-contained) ----------
function AUDIT() {
  const R = { clip: [], out: [], sub: [] }, vw = innerWidth, vh = innerHeight, cs = (e) => getComputedStyle(e), win = document.querySelector("#win");
  const SKIP = ".webpage, .talk, .doc, .cover, #tip, #toast, #lenses, #bar, #hint";
  const vis = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const c = cs(n); if (c.display === "none" || c.visibility === "hidden" || +c.opacity < 0.05) return false; } const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).join(".") : "") + (e.dataset && (e.dataset.act || e.dataset.pop || e.dataset.place || e.dataset.page) ? `[${e.dataset.act || e.dataset.pop || e.dataset.place || e.dataset.page}]` : "");
  const own = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const txt = (e) => (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60);
  const content = (e) => own(e) || /^(BUTTON|INPUT|TEXTAREA|IMG|SVG)$/i.test(e.tagName);
  const els = [...win.querySelectorAll("*")].filter((e) => !e.closest(SKIP) && !e.parentElement.closest("svg") && vis(e));
  // clipped text: overflow that is neither ellipsized, scrolled nor line-clamped
  for (const e of els) { const c = cs(e); if (c.display.startsWith("inline") || /^(INPUT|TEXTAREA|SELECT|SVG|IMG)$/i.test(e.tagName) || !e.clientWidth) continue;
    if (c.textOverflow === "ellipsis" || c.webkitLineClamp !== "none" || (c.maskImage || c.webkitMaskImage || "none") !== "none") continue;
    const hid = /hidden|clip/.test(c.overflowX), hidY = /hidden|clip/.test(c.overflowY);
    if (!own(e)) continue;
    if (!/auto|scroll/.test(c.overflowX) && e.scrollWidth > e.clientWidth + 1 && (hid || c.overflowX === "visible")) R.clip.push(`${name(e)} "${txt(e)}" ${e.scrollWidth}>${e.clientWidth}px wide`);
    else if (hidY && !/auto|scroll/.test(c.overflowY) && e.scrollHeight > e.clientHeight + 1) R.clip.push(`${name(e)} "${txt(e)}" ${e.scrollHeight}>${e.clientHeight}px tall`); }
  // sticking out of the window (partly), or out of its popover / dialog / sheet
  const clipped = (e, stop, axis) => { for (let n = e.parentElement; n; n = n.parentElement) { const c = cs(n); if (axis ? c["overflow" + axis] !== "visible" : c.overflowX !== "visible" || c.overflowY !== "visible") return true; if (n === stop) break; } return false; };
  for (const e of els) { if (!content(e) || e.closest("#grip, #lights, #edge")) continue; const r = e.getBoundingClientRect(), partly = (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1), gone = r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh;
    if (partly && !gone && !clipped(e, document.body)) R.out.push(`window: ${name(e)} "${txt(e)}" ${["left", "top", "right", "bottom"].map((k) => Math.round(r[k])).join(",")}`); }
  for (const box of document.querySelectorAll("#over > *, #dialog .win, .sheet, .pick, [role=dialog], [role=menu]")) { if (!vis(box)) continue; const b = box.getBoundingClientRect(), label = name(box);
    for (const e of box.querySelectorAll("*")) { if (!content(e) || e.parentElement.closest("svg") || !vis(e)) continue; const r = e.getBoundingClientRect(), x = clipped(e, box, "X"), y = clipped(e, box, "Y");
      if ((!x && (r.left < b.left - 1.5 || r.right > b.right + 1.5)) || (!y && (r.top < b.top - 1.5 || r.bottom > b.bottom + 1.5))) R.out.push(`${label}: ${name(e)} "${txt(e)}" sticks out by ${Math.round(Math.max(b.left - r.left, r.right - b.right, b.top - r.top, r.bottom - b.bottom))}px`); } }
  // subtitles: a smaller / muted text block right under a title. Rows may carry one only if it differs between sibling rows (data).
  const ROW = ".ln, .row, .item, li, [role=menuitem], [data-k]", CTL = "input,textarea,select,[role=switch],[role=radio],.sw,.seg,[data-pop=sel],[data-sw],[data-set]", found = [];
  const parse = (c) => c.match(/[\d.]+/g).map(Number), same = (a, b) => parse(a).join() === parse(b).join(), kin = (a) => [...(a.parentElement?.children || [])].filter((x) => x.tagName === a.tagName && x.className === a.className).length >= 2;
  const rowOf = (T) => { let r = T.closest(ROW); if (r) return r; let a = T; for (let i = 0; i < 4 && a.parentElement; i++, a = a.parentElement) if (kin(a)) return a; return null; };
  for (const T of els) { if (!own(T) || !(/^(H[1-6]|LABEL|B|STRONG)$/.test(T.tagName) || +cs(T).fontWeight >= 500)) continue;
    const S = T.nextElementSibling || (T.parentElement.childElementCount === 1 ? T.parentElement.nextElementSibling : null); if (!S || !vis(S) || S.closest(SKIP) || /^(PRE|CODE)$/.test(S.tagName) || /mono/i.test(cs(S).fontFamily)) continue;
    const st = (S.innerText || "").trim(); if (!st || st.length > 240 || S.querySelector("button,input,textarea,select,[data-pop],svg") || /^(H[1-6]|LABEL)$/.test(S.tagName)) continue;
    const a = T.getBoundingClientRect(), b = S.getBoundingClientRect(), ct = cs(T), cx = cs(S);
    if (!(b.top >= a.top + a.height * 0.5 && b.top >= a.bottom - 3 && b.top - a.bottom <= 14 && (Math.abs(b.left - a.left) <= 8 || Math.abs((b.left + b.right) / 2 - (a.left + a.right) / 2) <= 8))) continue;
    const fs = parseFloat(cx.fontSize), ft = parseFloat(ct.fontSize); if (!(fs < ft || (fs === ft && (!same(cx.color, ct.color) || +cx.opacity < 1))) || +cx.fontWeight > +ct.fontWeight) continue;
    const row = rowOf(T); found.push({ row, text: st.slice(0, 70), under: txt(T), field: !row || !!row.querySelector("[role^=menuitem][aria-checked]") || row.matches("[role^=menuitem][aria-checked]") || !!row.querySelector(CTL) && !row.querySelector(".box, .face, .tile, .lead, img") && !row.matches("button, .row, .item, [role=menuitem]") }); }
  const byList = new Map(); for (const f of found) if (!f.field) { const k = f.row.parentElement; byList.set(k, [...(byList.get(k) || []), f]); }
  // short single words ("Running") count as per-row status data
  for (const f of found) { const g = byList.get(f.row?.parentElement) || []; if (!f.field && (new Set(g.map((x) => x.text)).size >= 2 || f.text.length <= 14)) continue; R.sub.push(`"${f.text}" under "${f.under}" (${f.field ? "title or field label" : "list row, same text in every row"})`); }
  const bar = document.querySelector("#bar"); if (bar && vis(bar)) { if (bar.scrollWidth > bar.clientWidth + 1) R.out.push(`#bar: ${bar.scrollWidth}px of controls in ${bar.clientWidth}px`); for (const e of bar.querySelectorAll("button, select, label, input")) { const r = e.getBoundingClientRect(); if (r.width && (r.left < 4 || r.right > vw - 4)) R.out.push(`#bar: "${(e.innerText || e.getAttribute("aria-label") || e.value || e.tagName).trim().slice(0, 20)}" ${r.left < 4 ? "cut off or touching the left edge" : "cut off or touching the right edge"} (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`); } }
  for (const k of Object.keys(R)) R[k] = [...new Set(R[k])].slice(0, 12); return R;
}
// positions of every box in/under the hover targets, so a hover can be diffed
function BOXES(i) { const HOVERSEL = "#nav .row, #list .row, #strip .tab, #ptabs > *"; const t = [...document.querySelectorAll(HOVERSEL)].filter((e) => e.getClientRects().length)[i]; if (!t) return null; const o = {}; [t.parentElement, t, ...t.querySelectorAll("*")].slice(0, 40).forEach((e, n) => { const r = e.getBoundingClientRect(); o[n + ":" + e.tagName + (e.className?.baseVal ?? e.className)] = r.width && r.height ? [r.x, r.y, r.width, r.height] : null; }); return { n: [...document.querySelectorAll(HOVERSEL)].filter((e) => e.getClientRects().length).length, name: (t.innerText || t.getAttribute("aria-label") || t.className).trim().slice(0, 24), at: t.getBoundingClientRect().toJSON(), o }; }
// every clickable popover trigger that is really on top at its centre, one per signature
function TRIGGERS(want) { const seen = new Set(), out = []; for (const e of document.querySelectorAll("[data-pop], [data-act=find]")) { const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest("[inert]")) continue; const x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); if (!top || !(top === e || e.contains(top))) continue;
  const sig = ["pop", "of", "act"].map((k) => e.dataset[k] ?? "").join("|") + "|" + (e.getAttribute("aria-label") || ""); if (!seen.has(sig)) { seen.add(sig); out.push({ sig, name: (e.dataset.pop || e.dataset.act) + (e.dataset.of ? "-" + e.dataset.of : ""), x, y }); } } return want ? out.find((t) => t.sig === want) : out; }
function LAYER() { const o = document.querySelector("#over"), kids = o ? [...o.children].filter((e) => e.getBoundingClientRect().width) : []; return { n: kids.length, ex: !!document.querySelector("[data-pop][aria-expanded=true]"), box: kids.length ? kids.map((k) => k.getBoundingClientRect().toJSON()) : null, dlg: document.querySelector("#dialog")?.dataset.on === "yes" }; }

// ---------- one screen ----------
const fails = [], warns = [], shots = [];
const fail = (s, kind, msg) => fails.push({ s, kind, msg }), warn = (s, kind, msg) => warns.push({ s, kind, msg });
async function runScreen(browser, s) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: H }, reducedMotion: "reduce", colorScheme: s.theme }), p = await ctx.newPage(), errs = new Set();
  p.on("pageerror", (e) => errs.add("page error: " + e.message.split("\n")[0])); p.on("console", (m) => m.type() === "error" && errs.add("console error: " + m.text().slice(0, 140)));
  const url = new URL("../index.html", import.meta.url).href + "?" + s.q + (s.q ? "&" : "") + "theme=" + s.theme;
  const load = async () => { await p.goto(url); await p.waitForFunction(() => document.documentElement.dataset.ready === "yes", null, { timeout: 4000 }).catch(() => {}); for (const c of s.steps || []) { const l = p.locator(c).first(); if (!(await l.count())) { fail(s.name, "open", `no element for ${c}`); continue; } await l.click({ timeout: 3000 }).catch((e) => fail(s.name, "open", `click ${c}: ${e.message.split("\n")[0]}`)); await wait(p, 250); } await wait(p); };
  const audit = async (name, clip) => { const r = await p.evaluate(AUDIT).catch((e) => ({ clip: [], out: [], sub: [], err: e.message })); if (r.err) fail(name, "error", "audit crashed: " + r.err);
    for (const k of ["clip", "out", "sub"]) for (const m of r[k]) fail(name, { clip: "overflow", out: "overflow", sub: "subtitle" }[k], m);
    const file = `${RAW}${name.replace(/[^\w.~-]+/g, "_")}.png`; await p.screenshot({ path: file, clip }).catch(() => {}); shots.push({ name, file, s, pop: name.includes("~") }); };
  try {
    await load(); if (s.expect && !(await p.locator(s.expect).count())) fail(s.name, "open", `screen did not open (no ${s.expect})`);
    await audit(s.name);
    if (s.hover) for (let i = 0; i < 9; i++) { const a = await p.evaluate(BOXES, i); if (!a) break; if (i >= a.n) break; await p.mouse.move(a.at.x + a.at.width / 2, a.at.y + a.at.height / 2); await wait(p, 160); const b = await p.evaluate(BOXES, i);
      const moved = b && Object.keys(a.o).filter((k) => a.o[k] && b.o[k] && a.o[k].some((v, j) => Math.abs(v - b.o[k][j]) > 0.5)); if (moved?.length) warn(s.name, "hover", `"${a.name}" moves on hover: ${moved.slice(0, 3).join(", ")}`); await p.mouse.move(2, H - 2); await wait(p, 100); }
    if (s.pops) { const list = (await p.evaluate(TRIGGERS)).slice(0, 10);
      for (const t of list) { const n = `${s.name}~${t.name}`, before = await p.evaluate(LAYER); const at = await p.evaluate(TRIGGERS, t.sig); if (!at) { fail(n, "open", "trigger vanished"); continue; } t.x = at.x; t.y = at.y; await p.mouse.click(t.x, t.y); await wait(p, 350); const L = await p.evaluate(LAYER);
        if (!(L.n || L.ex || L.dlg !== before.dlg)) { fail(n, "open", "trigger did nothing"); continue; }
        const b = L.box?.reduce((u, r) => ({ x: Math.min(u.x, r.x), y: Math.min(u.y, r.y), r: Math.max(u.r, r.right), b: Math.max(u.b, r.bottom) }), { x: 1e5, y: 1e5, r: 0, b: 0 }), q = await p.evaluate(TRIGGERS, t.sig).catch(() => null) || t, pad = 24;
        const clip = b ? (() => { const x = Math.max(0, Math.min(b.x, q.x) - pad), y = Math.max(0, Math.min(b.y, q.y) - pad), r = Math.min(s.w, Math.max(b.r, q.x) + pad), bt = Math.min(H, Math.max(b.b, q.y) + pad); return { x, y, width: Math.max(r - x, 60), height: Math.max(bt - y, 60) }; })() : undefined;
        await audit(n, clip); await p.keyboard.press("Escape"); await wait(p, 300); const A = await p.evaluate(LAYER);
        if (A.n || (A.ex && !before.ex) || (A.dlg && !before.dlg)) { fail(n, "escape", "still open after Escape"); await load(); } }
    }
    if (s.sub) { const row = p.locator("#view [data-sel]").first(); if (await row.count()) { const was = await p.locator("#view").innerText(); await row.click({ timeout: 3000 }).catch(() => {}); await wait(p); await audit(s.name + "~open"); await p.keyboard.press("Escape"); await wait(p, 300);
      if ((await p.locator("#view").innerText()) !== was) fail(s.name + "~open", "escape", "Escape does not return to the list"); } }
    if (s.dialog) { await p.keyboard.press("Escape"); await wait(p, 300); if (await p.evaluate(() => document.querySelector("#dialog")?.dataset.on === "yes")) fail(s.name, "escape", "workspace dialog still open after Escape"); }
  } catch (e) { fail(s.name, "error", "runner: " + e.message.split("\n")[0]); }
  for (const e of errs) fail(s.name, "error", e); await ctx.close();
}

// ---------- discovery ----------
const browser = await launch(), probe = await browser.newPage({ viewport: { width: W, height: H }, reducedMotion: "reduce" }), base = new URL("../index.html", import.meta.url).href;
const list = async (q, sel, attr) => { await probe.goto(base + "?" + q); await wait(probe, 600); return probe.evaluate(([s, a]) => [...document.querySelectorAll(s)].map((e) => e.dataset[a]), [sel, attr]); };
probe.on("pageerror", (e) => fail("discovery", "error", e.message));
const setPages = await list("page=general", "#prefs [data-page]", "page"), wsPages = await list("page=ws-general", "#dialog [data-wp]", "wp"), places = await list("", "#nav [data-place]", "place");
for (const [k, v] of [["settings pages", setPages], ["workspace pages", wsPages], ["places", places]]) if (!v.length) fail("discovery", "error", `found no ${k}`);
await probe.close();

// ---------- screen list: [name, query, group, opts] x light | dark | narrow ----------
const all_ = [], base_ = [];
const add = (name, q, group, o = {}) => base_.push({ name, q, group, ...o });
for (const v of "ABCD") for (const st of ["solid", "frosted", "liquid", "grain"]) add(`shell-${v}-${st}`, `layout=${v}&style=${st}`, "shell", { variants: ["light", "dark"] });
const MAIN = { pops: true, hover: true, variants: ["light", "dark", "narrow"] };
add("main", "", "shell", MAIN); add("busy", "state=busy", "shell", MAIN); add("new", "state=new", "shell", MAIN); add("main-faces", "bots=faces", "shell", { variants: ["light", "dark"] });
for (const k of places) { for (const st of ["usual", "busy", "new"]) add(`place-${k}${st === "usual" ? "" : "-" + st}`, `place=${k}&state=${st}`, "places", { ...MAIN, sub: st === "usual", expect: "#view" }); }
for (const p of setPages) add(`set-${p}`, "", "settings", { ...MAIN, hover: false, steps: ["[data-act=settings]", `#prefs [data-page=${p}]`], expect: `#prefs [data-page=${p}][aria-current=page]`, nq: `page=${p}` });
for (const p of wsPages) add(`ws-${p}`, "page=ws-general", "workspace", { ...MAIN, hover: false, dialog: true, steps: p === "general" ? [] : [`#dialog [data-wp=${p}]`], expect: `#dialog [data-wp=${p}][aria-current=page]` });
const ALLS = [["chat", ""], ["settings", "page=general"], ["workspace", "page=ws-general", { dialog: true }], ...places.map((k) => [k, "place=" + k])], STY = ["solid", "frosted", "liquid", "grain"];
if (ALL) for (const v of "ABCD") for (const [sc, q, o] of ALLS) for (const [vn, extra, w] of [["wide", "bots=list", W], ["narrow", "bots=list", 900], ["faces", "bots=faces", W]]) for (const st of STY) for (const th of ["light", "dark"])
  all_.push({ name: `all-${v}-${sc}-${vn}-${st}-${th}`, q: `layout=${v}&style=${st}&${extra}&${q}`, group: "all", theme: th, w, variant: vn === "narrow" ? "narrow" : th, all: { v, sc, vn, st, th }, pops: sc === "chat" && vn === "wide", ...o });
const screens = base_.flatMap((b) => (b.variants || ["light", "dark", "narrow"]).map((v) => { const wide = v !== "narrow"; return { ...b, name: b.name + (v === "light" ? "" : "." + v), theme: v === "dark" ? "dark" : "light", w: wide ? W : 900, q: !wide && b.nq ? b.nq : b.q, steps: !wide && b.nq ? [] : b.steps, pops: b.pops && v !== "narrow" || (b.pops && b.name === "main"), hover: b.hover && wide, variant: v }; }))
  .concat(all_).filter((s) => !only || only.test(s.name));
console.log(`checking ${screens.length} screens (${setPages.length} settings pages, ${wsPages.length} workspace pages, ${places.length} places) ...`);
const t0 = Date.now(), queue = [...screens]; let done = 0;
await Promise.all(Array.from({ length: PAR }, async () => { for (let s; (s = queue.shift()); ) { await runScreen(browser, s); process.stdout.write(`\r${++done}/${screens.length} `); } }));
console.log();

// ---------- contact sheets ----------
const groupOf = (x) => (x.s.all ? (x.pop ? "popovers-all" : null) : x.s.variant === "narrow" ? "narrow" : x.pop ? "popovers" : x.s.variant === "dark" ? "dark" : x.s.group), bad = new Set(fails.map((f) => f.s)), made = [];
const byGroup = {}; for (const x of shots) if (groupOf(x)) (byGroup[groupOf(x)] ||= []).push(x);
const allSheets = {}; for (const x of shots) if (x.s.all && !x.pop) (allSheets[`${x.s.all.v}-${x.s.all.sc}-${x.s.all.vn}`] ||= []).push(x); // one sheet per layout x screen x width/rail/bots: 4 styles across, light then dark
const sheet = await browser.newPage({ viewport: { width: 1480, height: 900 } }), tile = (x, label) => `<div><div style="height:225px;background:#777;display:grid"><img src="file://${x.file}" style="width:360px;height:225px;object-fit:contain"></div><div style="padding:3px 0;${bad.has(x.name) ? "color:#ff8a80;font-weight:700" : ""}">${bad.has(x.name) ? "✗ " : ""}${label || x.name}</div></div>`;
const makeSheet = async (id, tiles, dir = "") => { fs.mkdirSync(OUT + dir, { recursive: true }); fs.writeFileSync(RAW + "_sheet.html", `<body style="margin:0;padding:10px;background:#333;font:12px system-ui;color:#eee"><div style="display:grid;grid-template-columns:repeat(4,360px);gap:10px">${tiles.join("")}</div></body>`);
  await sheet.goto("file://" + RAW + "_sheet.html"); await sheet.waitForLoadState("load"); await wait(sheet, 300); await sheet.screenshot({ path: `${OUT}${dir}${id}.png`, fullPage: true }); made.push(dir + id); };
for (const [g, xs] of Object.entries(byGroup)) { xs.sort((a, b) => a.name.localeCompare(b.name)); for (let i = 0; i * 20 < xs.length; i++) await makeSheet(xs.length > 20 ? `${g}-${i + 1}` : g, xs.slice(i * 20, i * 20 + 20).map((x) => tile(x))); }
for (const [id, xs] of Object.entries(allSheets)) { xs.sort((a, b) => b.s.all.th.localeCompare(a.s.all.th) || STY.indexOf(a.s.all.st) - STY.indexOf(b.s.all.st)); await makeSheet(id, xs.map((x) => tile(x, `${x.s.all.st} ${x.s.all.th}`)), "all/"); }
await browser.close();

// ---------- summary ----------
const rep = [], say = (m) => { console.log(m); rep.push(m); };
const group = (l) => l.reduce((m, f) => ((m[f.kind] ||= []).push(f), m), {});
for (const [title, l] of [["FAIL", fails], ["WARN", warns]]) { for (const [k, fs_] of Object.entries(group(l))) { say(`\n${title} ${k} (${fs_.length})`); const per = {}; for (const f of fs_) (per[f.msg] ||= []).push(f.s); for (const [m, ss] of Object.entries(per).slice(0, 40)) say(`  ${m}\n      on ${ss.length > 4 ? ss.slice(0, 4).join(", ") + ` +${ss.length - 4} more` : ss.join(", ")}`); if (Object.keys(per).length > 40) say(`  ... ${Object.keys(per).length - 40} more distinct`); } }
say(`\n${screens.length} screens, ${shots.length} captures, ${Object.keys(group(fails)).map((k) => `${k}: ${group(fails)[k].length}`).join(", ") || "no failures"}; ${warns.length} warnings; sheets in shots/check/ (${made.join(", ")}); ${Math.round((Date.now() - t0) / 1000)}s`);
fs.writeFileSync(OUT + "report.txt", rep.join("\n") + "\n");
process.exit(fails.length ? 1 : 0);
