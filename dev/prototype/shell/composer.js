// Composer v1 (prototype). Mounts into [data-composer-host]; until that exists it docks itself at the bottom of the main sheet.
(() => {
  const root = document.documentElement;
  const P = (d, extra = "") => `<svg width="__S__" height="__S__" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;
  const ICONS = {
    paperclip: P('<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>'),
    up: P('<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>'),
    stop: `<svg width="__S__" height="__S__" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2.5"/></svg>`,
    x: P('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    pencil: P('<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>'),
    clock: P('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
    chevron: P('<path d="m6 9 6 6 6-6"/>'),
    check: P('<path d="M20 6 9 17l-5-5"/>'),
    file: P('<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>'),
    summary: P('<path d="M15 12H3"/><path d="M17 18H3"/><path d="M21 6H3"/>'),
    chatplus: P('<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/><path d="M12 8v6"/><path d="M9 11h6"/>'),
    users: P('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
    bulb: P('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>'),
    down: P('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>'),
    reload: P('<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>'),
  };
  const ic = (n, s = 16) => ICONS[n].replaceAll("__S__", s);
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

  const BOTS = [
    { id: "manager", n: "Manager", d: "Keeps track of everything" },
    { id: "personal", n: "Personal", d: "Trips, errands and plans" },
    { id: "research", n: "Research", d: "Looks things up and reads" },
    { id: "devbox", n: "Home devbox", d: "Looks after your home setup" },
  ];
  const COMMANDS = [
    { id: "summary", n: "Summarize this chat", d: "Get the short version", i: "summary" },
    { id: "fresh", n: "Start a new chat", d: "Begin again with a clean page", i: "chatplus" },
    { id: "switch", n: "Talk to someone else", d: "Pick a different bot", i: "users" },
    { id: "think", n: "Think it through", d: "Take more time on the next answer", i: "bulb" },
    { id: "reload", n: "Refresh the assistant", d: "Reload its tools and notes", i: "reload" },
  ];
  const FILES = [
    { n: "Itinerary.pdf", d: "Updated 2 minutes ago" },
    { n: "Budget 2027", d: "Yesterday" },
    { n: "Lease.pdf", d: "Last week" },
  ];
  const THUMB = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='104' height='104'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='%23f2c9a0'/%3E%3Cstop offset='.6' stop-color='%23f7e3c8'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='104' height='104' fill='url(%23g)'/%3E%3Ccircle cx='72' cy='32' r='11' fill='%23fff6e6'/%3E%3Cpath d='M0 78 L28 50 L52 72 L74 54 L104 82 V104 H0Z' fill='%23c98a63'/%3E%3Cpath d='M0 92 L34 70 L64 90 L104 74 V104 H0Z' fill='%238f5f4a'/%3E%3C/svg%3E\")";

  // One record per chat tab: its draft, its queue, its conversation and the reply that is running. S reads and writes the current one.
  const tabs = new Map();
  const rec = (id) => { if (!tabs.has(id)) tabs.set(id, { id, text: "", atts: [], queue: [], working: false, msgs: [], stream: null, who: null, pageBot: null }); return tabs.get(id); };
  let cur = rec("0:Plan Lisbon trip"), sawEvent = false;
  const S = { menu: null, think: "Balanced", active: 0, state: "empty", mode: "docked", whoOpen: false };
  for (const k of ["text", "atts", "queue", "working"]) Object.defineProperty(S, k, { get: () => cur[k], set: (v) => { cur[k] = v; } });
  Object.defineProperty(S, "who", { get: () => cur.who || "manager", set: (v) => { cur.who = v; } });
  let host = null, cmp = null, auto = null;

  const html = `
  <div class="cmp-col">
    <div class="cmp-hello" aria-hidden="true"><img id="cmpHelloImg" src="marks/bot-manager.svg" alt="" draggable="false"><h2>How can I help today?</h2></div>
    <div class="cmpw">
      <button class="cmp-jump" id="cmpJump" hidden>${ic("down", 14)}<span>Jump to latest</span></button>
      <div class="cmp-menu" id="cmpMenu" role="listbox" hidden></div>
      <div class="cmp-menu who-menu" id="cmpWho" hidden></div>
      <div class="cmp-card">
        <div class="cmp-q" id="cmpQ"></div>
        <div class="cmp-atts" id="cmpAtts"></div>
        <textarea class="cmp-ta" id="cmpTa" rows="1" data-selectable spellcheck="false" aria-label="Message"></textarea>
        <div class="cmp-row">
          <button class="ibtn" id="cmpAttach" title="Attach a file or photo" aria-label="Attach a file or photo">${ic("paperclip")}</button>
          <div class="who"><button class="who-b" id="cmpWhoB" aria-haspopup="listbox" aria-expanded="false" title="Who answers"></button></div>
          <span class="sp"></span>
          <button class="cmp-send" id="cmpSend" data-mode="rest"></button>
        </div>
      </div>
    </div>
  </div>`;

  const $ = (id) => cmp.querySelector("#" + id);
  const visible = (el) => el.getClientRects().length > 0;

  // ── Placement ─────────────────────────────────────────────
  function place() {
    const real = [...document.querySelectorAll("[data-composer-host]")].find(visible);
    let target = real;
    if (!target) {
      const win = [...document.querySelectorAll(".win")].find(visible);
      const sheet = win && win.querySelector(".sheet");
      if (!sheet) return;
      auto = auto || Object.assign(document.createElement("div"), { className: "cmp-auto-host" });
      if (auto.parentElement !== sheet) sheet.appendChild(auto);
      target = auto;
    }
    if (target !== host) { host = target; host.appendChild(cmp); fit(); }
  }
  const sheetH = () => { const s = host && host.closest(".sheet"); return s ? s.clientHeight : innerHeight; };
  function fit() {
    const ta = $("cmpTa");
    ta.style.height = "auto";
    const max = Math.max(96, Math.round(sheetH() * 0.4));
    ta.style.height = Math.min(ta.scrollHeight, max) + "px";
    ta.style.overflowY = ta.scrollHeight > max ? "auto" : "hidden";
    root.style.setProperty("--cmp-h", (S.mode === "centered" ? 0 : cmp.offsetHeight) + "px");
  }

  // ── Render ────────────────────────────────────────────────
  const has = () => S.text.trim().length > 0 || S.atts.length > 0;
  const splitName = (n) => { const i = n.lastIndexOf("."); return i > 0 && n.length - i <= 6 ? [n.slice(0, i), n.slice(i)] : [n, ""]; };
  function renderAtts() {
    $("cmpAtts").innerHTML = S.atts.map((a, i) => {
      const rm = `<button class="rm" data-rm="${i}" aria-label="Remove ${esc(a.name || a.title)}" title="Remove">${ic("x", 10)}</button>`;
      if (a.kind === "image") return `<span class="att img" data-thumb title="${esc(a.name)}" role="img" aria-label="${esc(a.name)}">${rm}</span>`;
      if (a.kind === "cmd") return `<span class="att cmd"><span style="color:var(--icon);display:grid">${ic(a.icon, 14)}</span>${esc(a.title)}${rm}</span>`;
      const [st, ex] = splitName(a.name);
      return `<span class="att file" title="${esc(a.name)}"><span class="fi">${ic("file", 20)}</span><span class="fn"><span class="nm"><span class="fst">${esc(st)}</span><span class="fex">${esc(ex)}</span></span><small>${esc(a.size)}</small></span>${rm}</span>`;
    }).join("");
  }
  function paintThumbs() { for (const t of cmp.querySelectorAll("[data-thumb]")) t.style.backgroundImage = THUMB; }
  function renderQueue() {
    $("cmpQ").innerHTML = S.queue.map((m, i) => `<div class="cmp-qi">${ic("clock", 14)}<span class="qt">${esc(m.split("\n")[0])}</span>${S.working ? `<span class="ql">Sends when done</span>` : `<button class="qsend" data-qsend="${i}">Send now</button>`}` +
      `<button class="ibtn" data-qedit="${i}" aria-label="Edit this message" title="Edit">${ic("pencil", 14)}</button>` +
      `<button class="ibtn" data-qrm="${i}" aria-label="Remove this message" title="Remove">${ic("x", 14)}</button></div>`).join("");
  }
  function renderWho() {
    const b = BOTS.find((x) => x.id === S.who);
    $("cmpWhoB").innerHTML = `<img src="marks/bot-${b.id}.svg" alt="" draggable="false"><span class="wn">${b.n}</span>${S.think !== "Balanced" ? `<span class="wm">${S.think}</span>` : ""}${ic("chevron", 12)}`;
    $("cmpWhoB").setAttribute("aria-label", `Talking to ${b.n}. Change`);
  }
  function renderSend() {
    const btn = $("cmpSend");
    const mode = has() ? "send" : S.working ? "stop" : "rest";
    btn.dataset.mode = mode;
    btn.innerHTML = mode === "stop" ? ic("stop", 14) : ic("up", 16);
    btn.disabled = mode === "rest";
    btn.setAttribute("aria-label", mode === "stop" ? "Stop" : mode === "send" ? (S.working ? "Add to the queue" : "Send") : "Send");
    btn.title = mode === "stop" ? "Stop" : mode === "send" ? (S.working ? "Add to the queue" : "Send") : "Write something to send";
    const name = BOTS.find((x) => x.id === S.who).n;
    $("cmpHelloImg").src = `marks/bot-${S.who}.svg`;
    $("cmpTa").placeholder = S.working ? "Add a message for after this reply" : `Ask ${name} anything`;
  }
  function renderMenu() {
    const el = $("cmpMenu");
    if (!S.menu) { el.hidden = true; return; }
    const m = S.menu;
    const rows = m.rows();
    if (S.active >= rows.length) S.active = 0;
    let out = "", lastG = "";
    rows.forEach((r, i) => {
      if (r.g && r.g !== lastG) { out += `<div class="gl">${r.g}</div>`; lastG = r.g; }
      out += `<button class="mi" role="option" data-mi="${i}" aria-selected="${i === S.active}">${r.avatar ? `<img class="mic" src="${r.avatar}" width="20" height="20" alt="">` : `<span class="mic">${ic(r.i, 16)}</span>`}<span class="mt"><span class="mn">${esc(r.n)}</span><span class="md">${esc(r.d)}</span></span></button>`;
    });
    el.innerHTML = out || `<div class="none">Nothing matches</div>`;
    el.hidden = false;
    el.setAttribute("aria-label", m.kind === "/" ? "Actions" : "Mention");
    const a = el.querySelector('[aria-selected="true"]'); if (a) a.scrollIntoView({ block: "nearest" });
  }
  function renderWhoMenu() {
    const el = $("cmpWho");
    if (!S.whoOpen) { el.hidden = true; $("cmpWhoB").setAttribute("aria-expanded", "false"); return; }
    el.innerHTML = `<div class="gl">Talk to</div>` + BOTS.map((b) => `<button class="mi" role="option" data-bot="${b.id}" aria-selected="${b.id === S.who}"><img class="mic" src="marks/bot-${b.id}.svg" width="20" height="20" alt=""><span class="mt"><span class="mn">${b.n}</span><span class="md">${b.d}</span></span>${b.id === S.who ? `<span class="ck">${ic("check", 14)}</span>` : ""}</button>`).join("") +
      `<div class="mdiv"></div><div class="gl">How much to think</div><div class="seg">${["Quick", "Balanced", "Thorough"].map((t) => `<button data-think="${t}" aria-pressed="${t === S.think}">${t}</button>`).join("")}</div>`;
    el.hidden = false; $("cmpWhoB").setAttribute("aria-expanded", "true");
  }
  function render() { renderAtts(); paintThumbs(); renderQueue(); renderWho(); renderSend(); renderMenu(); renderWhoMenu(); fit(); updatePill(); }

  // ── Menus from the text ───────────────────────────────────
  function menuFromText() {
    const ta = $("cmpTa"), before = S.text.slice(0, ta.selectionStart ?? S.text.length);
    let m = /(?:^|\n)\/([^\s/]*)$/.exec(before);
    if (m) return { kind: "/", q: m[1], start: before.length - m[1].length - 1 };
    m = /(?:^|\s)@([^\s@]*)$/.exec(before);
    if (m) return { kind: "@", q: m[1], start: before.length - m[1].length - 1 };
    return null;
  }
  function openMenu(spec) {
    if (!spec) { S.menu = null; return; }
    const q = spec.q.toLowerCase();
    if (!S.menu || S.menu.kind !== spec.kind) S.active = 0;
    S.menu = { ...spec, rows: () => spec.kind === "/"
      ? COMMANDS.filter((c) => !q || c.n.toLowerCase().includes(q) || c.id.includes(q)).map((c) => ({ ...c, ref: c }))
      : [...BOTS.filter((b) => !q || b.n.toLowerCase().includes(q)).map((b) => ({ n: b.n, d: b.d, avatar: `marks/bot-${b.id}.svg`, g: "Bots", text: "@" + b.n.replace(/\s/g, "") })),
         ...FILES.filter((f) => !q || f.n.toLowerCase().includes(q)).map((f) => ({ n: f.n, d: f.d, i: "file", g: "Files", text: "@" + f.n.replace(/\s/g, "") }))] };
  }
  function pick(i) {
    const row = S.menu && S.menu.rows()[i]; if (!row) return;
    const ta = $("cmpTa"), end = ta.selectionStart ?? S.text.length;
    const start = S.menu.start;
    if (S.menu.kind === "/") {
      S.text = S.text.slice(0, start) + S.text.slice(end);
      S.atts = S.atts.filter((a) => a.kind !== "cmd").concat({ kind: "cmd", title: row.n, icon: row.i });
    } else {
      S.text = S.text.slice(0, start) + row.text + " " + S.text.slice(end);
    }
    ta.value = S.text;
    const caret = S.menu.kind === "/" ? start : start + row.text.length + 1;
    S.menu = null; render(); ta.focus(); ta.setSelectionRange(caret, caret);
  }

  // ── Conversation (what this tab has said, kept here so every tab keeps its own) ──
  const ANSWERS = [
    [/flight|fly|land|airline|airport/i, "Two flights stand out for Thursday. The direct one lands at 9:40 and costs about $420 each. The one with a stop lands at 11:15 and saves $180 in total, but the connection is only 55 minutes.\n\nI would take the direct one. Want me to hold it while you decide?"],
    [/hotel|room|stay|neighbou?rhood|where to sleep/i, "For a calm stay I would look at Príncipe Real or Alfama. Príncipe Real is greener and quiet at night. Alfama puts you inside the old streets, but the hills are steep with luggage.\n\nTell me your budget per night and I will narrow it to three places."],
    [/weather|rain|jacket|forecast|umbrella/i, "May in Lisbon is mild, around 22 degrees by day and cooler in the evening. Showers are possible but short.\n\nPack a light jacket and comfortable shoes. If it rains on the Sintra day, the palace is still worth it, just bring a small umbrella."],
    [/summar|short version|recap|tl;?dr/i, "Here is the short version. You are going to Lisbon for four days in May with a calm pace: Alfama, Belém, Sintra, and one museum.\n\nStill open: which flight to book and where to stay. I can take either next."],
  ];
  const FALLBACK = "Sure, I can help with that. Here is how I would start: first I would check what you already have, then list two or three options with the trade-offs.\n\nIf you share a little more detail, I can make it specific.";
  const answerFor = (t) => (ANSWERS.find(([re]) => re.test(t)) || [0, FALLBACK])[1];
  const botOf = (id) => BOTS.find((b) => b.id === id) || BOTS[0];
  const paras = (t) => t.split("\n\n").map((p) => `<p>${esc(p)}</p>`).join("");

  const mainBody = () => document.querySelector(".stage > .sheet .zone.body") || document.querySelector(".sheet .zone.body");
  const ensureChat = () => { const z = mainBody(); if (!z) return null; let c = z.querySelector(".chat"); if (!c) { c = document.createElement("div"); c.className = "chat"; z.appendChild(c); } return c; };
  const near = () => { const z = mainBody(); return !z || z.scrollHeight - z.scrollTop - z.clientHeight < 140; };
  const toBottom = (smooth) => { const z = mainBody(); if (z) z.scrollTo({ top: z.scrollHeight, behavior: smooth ? "smooth" : "instant" }); };
  const nodesFor = (m, r) => {
    const mk = (tag, cls, inner) => { const d = document.createElement(tag); d.className = cls; d.dataset.cmpMsg = ""; if (inner != null) d.innerHTML = inner; return d; };
    if (m.r === "u") {
      const out = [];
      if (m.text.trim()) { const d = mk("div", "msg-u"); d.textContent = m.text; out.push(d); }
      if (m.atts && m.atts.length) out.push(mk("div", "msg-files", m.atts.map((a) => `<span>${ic(a.kind === "image" ? "paperclip" : "file", 13)}<b>${esc(a.name || a.title)}</b></span>`).join("")));
      return out;
    }
    if (m.state === "thinking") return [(m.el = mk("div", "cmp-think", `<img src="marks/bot-${botOf(r.who).id}.svg" alt="" width="18" height="18"><span>Thinking</span>`))];
    if (m.state === "wait") return [];
    return [(m.el = mk("div", "msg-a", assistantHtml(m)))];
  };
  const assistantHtml = (m) => paras(m.text) + (m.state === "stopped" ? `<div class="cmp-stopped">Stopped</div>` : "");
  function syncChat(force) {
    const chat = ensureChat(); if (!chat) return;
    const want = cur.msgs.reduce((n, m) => n + (m.r === "u" ? (m.text.trim() ? 1 : 0) + (m.atts && m.atts.length ? 1 : 0) : m.state === "wait" ? 0 : 1), 0);
    const have = chat.querySelectorAll("[data-cmp-msg]");
    if (!force && chat.dataset.cmpTab === cur.id && have.length === want) return;
    have.forEach((n) => n.remove());
    chat.dataset.cmpTab = cur.id;
    for (const m of cur.msgs) chat.append(...nodesFor(m, cur));
  }
  function followOrPill(wasNear) { if (wasNear) toBottom(false); updatePill(); }
  function updatePill() { const el = cmp && $("cmpJump"); if (el) el.hidden = !(cur.working && !near()) || !!S.menu; }

  // ── The simulated reply: a quiet pause, a "thinking" line, then words at 25 to 40 a second ──
  function startReply(r, text, o = {}) {
    const m = { r: "a", text: "", state: "wait" };
    r.msgs.push(m); r.working = true;
    const tokens = answerFor(text).match(/\S+|\n\n/g), rate = 25 + Math.random() * 15, timers = [];
    let n = 0;
    const later = (fn, ms) => { if (o.instant) fn(); else timers.push(setTimeout(fn, ms)); };
    const redraw = () => { if (r !== cur) return; const was = near(); if (!m.el || !m.el.isConnected) syncChat(true); else m.el.innerHTML = m.state === "thinking" ? m.el.innerHTML : assistantHtml(m); followOrPill(was); };
    const finish = () => { m.state = "done"; r.working = false; r.stream = null; redraw(); if (r === cur) render(); drain(r); };
    const tick = () => {
      if (n >= tokens.length) return finish();
      if (o.freezeAt != null && n >= o.freezeAt) { redraw(); return; }
      const t = tokens[n++]; m.text += (m.text && t !== "\n\n" && !m.text.endsWith("\n\n") ? " " : "") + t;
      redraw();
      if (o.instant) return tick();
      timers.push(setTimeout(tick, 1000 / rate));
    };
    r.stream = { m, cancel: () => timers.forEach(clearTimeout) };
    later(() => { m.state = "thinking"; if (r === cur) syncChat(true); toBottomIf(r); if (o.hold === "thinking") return; later(() => { m.state = "streaming"; if (r === cur) syncChat(true); tick(); }, 1300); }, 600);
    if (r === cur) render();
  }
  const toBottomIf = (r) => { if (r === cur) toBottom(false); };
  function drain(r) { // what was written while the reply ran goes now, one at a time
    if (r.working || !r.queue.length) return;
    const next = r.queue.shift();
    setTimeout(() => { if (r.working) { r.queue.unshift(next); return; } sendMsg(r, next, []); if (r === cur) render(); }, 500);
  }
  function sendMsg(r, text, atts) {
    r.msgs.push({ r: "u", text, atts });
    if (r === cur) { if (S.mode === "centered") setMode("docked"); syncChat(true); toBottom(true); }
    startReply(r, text);
  }
  function submit() {
    if (!has()) return;
    const text = S.text, atts = S.atts;
    if (S.working) { if (text.trim()) S.queue.push(text.trim()); }
    else sendMsg(cur, text, atts.filter((a) => a.kind !== "cmd"));
    S.text = ""; S.atts = []; S.menu = null; $("cmpTa").value = "";
    render();
  }
  function stop() {
    const r = cur;
    if (r.stream) { r.stream.cancel(); r.stream.m.state = "stopped"; r.stream = null; }
    r.working = false;
    syncChat(true); render(); updatePill(); // Stop is "hold on": what is queued stays queued
  }
  function sendQueued(i = 0) {
    if (cur.working || !cur.queue.length) return;
    const [m] = cur.queue.splice(i, 1);
    sendMsg(cur, m, []); render();
  }

  // ── Modes: docked at the foot, or centred with a greeting (a new blank chat) ──
  function setMode(mode) {
    if (!cmp || S.mode === mode) return;
    const card = cmp.querySelector(".cmp-card"), from = card.getBoundingClientRect().top;
    S.mode = mode; cmp.dataset.mode = mode;
    root.style.setProperty("--cmp-h", mode === "centered" ? "0px" : cmp.offsetHeight + "px");
    const to = card.getBoundingClientRect().top;
    if (card.animate && Math.abs(from - to) > 2 && !matchMedia("(prefers-reduced-motion: reduce)").matches) card.animate([{ transform: `translateY(${from - to}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.22,1,.36,1)" });
    fit();
  }

  // ── Following the tab ──
  function enterTab(d) {
    if (d.kind && d.kind !== "chat") return;
    const id = String(d.id ?? cur.id), next = rec(id);
    if (d.bot && next.pageBot !== d.bot) { next.pageBot = d.bot; next.who = (BOTS.find((b) => b.n.toLowerCase() === String(d.bot).toLowerCase() || b.id === String(d.bot).toLowerCase()) || BOTS[0]).id; }
    const changed = next !== cur;
    cur = next;
    S.menu = null; S.whoOpen = false;
    $("cmpTa").value = cur.text;
    if (d.blank !== undefined || d.mode) setMode(d.mode || (d.blank && !cur.msgs.length ? "centered" : "docked")); else if (changed && cur.msgs.length) setMode("docked");
    render(); syncChat(changed); updatePill(); // scroll is the tabs code's: it restores it per tab
  }
  function readTab() { // until the page sends shell:tabchange, read the same facts off the DOM
    const sheet = document.querySelector(".stage > .sheet"), t = document.querySelector('.tabgroup[data-g="main"] .tab.on');
    if (!sheet || !t) return null;
    return { kind: sheet.dataset.kind, bot: sheet.dataset.bot || null, id: `${t.dataset.i}:${t.title}` };
  }
  function pollTab() {
    if (sawEvent || !cmp) return;
    const d = readTab(); if (d && d.kind === "chat" && (String(d.id) !== cur.id || (d.bot && d.bot !== cur.pageBot))) enterTab(d);
  }

  function resetDemo() {
    if (cur.stream) cur.stream.cancel();
    Object.assign(cur, { text: "", atts: [], queue: [], working: false, msgs: [], stream: null });
    S.menu = null; S.whoOpen = false;
    setMode("docked");
  }
  function setState(name) {
    S.state = name; resetDemo();
    const T = $("cmpTa");
    const long = "Quarterly_financial_statements_and_supporting_schedules_final_v7_REVISED_copy_2026.pdf";
    const lines = Array.from({ length: 20 }, (_, i) => `${i + 1}. ${["Pack a light jacket", "Book the Sintra palace tickets", "Reserve dinner on Friday", "Download offline maps", "Check the tram 28 route"][i % 5]}`).join("\n");
    const ask = "What will the weather be like on those days?";
    const run = (o, then) => { cur.msgs.push({ r: "u", text: ask, atts: [] }); startReply(cur, ask, { instant: true, ...o }); syncChat(true); toBottom(false); if (then) then(); };
    if (name === "typing") S.text = "Can you also add a rainy day plan?\nIf it rains on day 3, I would like to swap Sintra for something indoors.\n\nIdeas I am considering:\n- the tile museum\n- a long lunch in Chiado\n- the aquarium, if it is good for adults";
    if (name === "attachments") S.atts = [{ kind: "image", name: "Hotel room.jpg" }, { kind: "file", name: "Itinerary.pdf", size: "84 KB" }], S.text = "Does this room look right for us?";
    if (name === "working") { S.working = true; S.queue = ["Also check train times from the airport"]; }
    if (name === "slash") S.text = "/";
    if (name === "mention") S.text = "Ask @";
    if (name === "paste") S.text = lines;
    if (name === "longname") S.atts = [{ kind: "image", name: "IMG_20261129_184502.jpg" }, { kind: "file", name: long, size: "2.4 MB" }];
    if (name === "thinking") run({ hold: "thinking" });
    if (name === "midstream") run({ freezeAt: 26 });
    if (name === "stopped") run({ freezeAt: 20 }, () => stop());
    if (name === "jump") run({ freezeAt: 26 }, () => { const z = mainBody(); z.scrollTop = Math.max(0, z.scrollHeight - z.clientHeight - 520); updatePill(); });
    if (name === "centered") { cur.msgs = []; syncChat(true); setMode("centered"); }
    T.value = S.text;
    if (name === "slash" || name === "mention") { T.setSelectionRange(S.text.length, S.text.length); openMenu(menuFromText()); }
    render(); updatePill();
    if (name === "paste") T.scrollTop = 0;
  }

  // ── Wire up ───────────────────────────────────────────────
  function mount() {
    cmp = document.createElement("div"); cmp.className = "cmp"; cmp.innerHTML = html;
    const T = $("cmpTa");
    T.addEventListener("input", () => { S.text = T.value; openMenu(menuFromText()); render(); });
    T.addEventListener("click", () => { openMenu(menuFromText()); renderMenu(); });
    T.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (S.menu) {
        const n = S.menu.rows().length;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); S.active = n ? (S.active + (e.key === "ArrowDown" ? 1 : n - 1)) % n : 0; renderMenu(); return; }
        if ((e.key === "Enter" || e.key === "Tab") && n) { e.preventDefault(); pick(S.active); return; }
      }
      if (e.key === "Escape") { if (S.menu || S.whoOpen) { e.preventDefault(); S.menu = null; S.whoOpen = false; renderMenu(); renderWhoMenu(); } return; }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!has() && !S.working && S.queue.length) sendQueued(); else submit(); }
    });
    cmp.addEventListener("click", (e) => {
      const t = e.target.closest("button"); if (!t) return;
      if (t.dataset.rm != null) { S.atts.splice(+t.dataset.rm, 1); render(); }
      else if (t.dataset.qrm != null) { S.queue.splice(+t.dataset.qrm, 1); render(); }
      else if (t.dataset.qsend != null) sendQueued(+t.dataset.qsend);
      else if (t.dataset.qedit != null) { const [m] = S.queue.splice(+t.dataset.qedit, 1); S.text = S.text ? S.text + "\n" + m : m; T.value = S.text; render(); T.focus(); T.setSelectionRange(S.text.length, S.text.length); }
      else if (t.dataset.mi != null) pick(+t.dataset.mi);
      else if (t.dataset.bot) { S.who = t.dataset.bot; S.whoOpen = false; render(); T.focus(); }
      else if (t.dataset.think) { S.think = t.dataset.think; render(); }
      else if (t.id === "cmpWhoB") { S.whoOpen = !S.whoOpen; S.menu = null; render(); }
      else if (t.id === "cmpAttach") { const n = S.atts.filter((a) => a.kind !== "cmd").length; S.atts.push(n % 2 ? { kind: "file", name: "Budget 2027.xlsx", size: "12 KB" } : { kind: "image", name: "Photo.jpg" }); render(); }
      else if (t.id === "cmpSend") { S.working && !has() ? stop() : submit(); }
      else if (t.id === "cmpJump") { toBottom(true); t.hidden = true; }
    });
    cmp.addEventListener("mousedown", (e) => { if (e.target.closest(".cmp-menu")) e.preventDefault(); });
    addEventListener("keydown", (e) => { if (e.key === "Escape" && (S.menu || S.whoOpen)) { S.menu = null; S.whoOpen = false; renderMenu(); renderWhoMenu(); } });
    document.addEventListener("mousedown", (e) => { if (S.whoOpen && !e.target.closest("#cmpWho, #cmpWhoB")) { S.whoOpen = false; renderWhoMenu(); } });
    if (window.ResizeObserver) new ResizeObserver(() => root.style.setProperty("--cmp-h", (S.mode === "centered" ? 0 : cmp.offsetHeight) + "px")).observe(cmp);
    addEventListener("resize", fit);
    document.addEventListener("scroll", (e) => { if (e.target.matches && e.target.matches(".sheet .zone.body")) updatePill(); }, true);
    document.addEventListener("shell:tabchange", (e) => { sawEvent = true; enterTab(e.detail || {}); });
    place(); setInterval(() => { place(); pollTab(); if (cmp) { syncChat(); } }, 300);
    new MutationObserver(place).observe(root, { attributes: true, attributeFilter: ["data-variant"] });
    addControl();
    const nav = performance.getEntriesByType("navigation")[0]; // the page rewrites the URL before this runs
    const want = new URLSearchParams(new URL(nav ? nav.name : location.href).search).get("composer");
    setState(want || "empty");
    const sel = document.getElementById("cmpState"); if (sel) sel.value = S.state;
  }
  function addControl() {
    const bar = document.querySelector(".bar"); if (!bar) return;
    const g = document.createElement("div"); g.className = "grp";
    const opts = [["empty", "Empty"], ["centered", "Centered (new chat)"], ["thinking", "Thinking"], ["midstream", "Mid-stream"], ["stopped", "Stopped"], ["jump", "Jump to latest"], ["typing", "Typing"], ["attachments", "Attachments"], ["working", "Working (static)"], ["slash", "Slash"], ["mention", "Mention"], ["paste", "20-line paste"], ["longname", "Long file name"]];
    g.innerHTML = `<span class="k">Composer</span><select id="cmpState" aria-label="Composer state">${opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>`;
    const toggle = bar.querySelector(".bar-toggle");
    bar.insertBefore(g, toggle || null);
    g.querySelector("select").onchange = (e) => setState(e.target.value);
  }
  window.__composer = { setState, S, setMode, enterTab };
  window.composer = { setMode };
  mount();
})();
