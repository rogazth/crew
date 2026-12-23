// PROTOTYPE, throwaway. The composer and the tray under it: models, access, machine, apps, and what runs beside the chat.
const BY = { claude: "Claude", codex: "Codex", grok: "Grok", opencode: "OpenCode" };
/* Every provider in one list, its logo says whose. The fact after a name is data that matters when picking (it costs nothing), never a description. */
const MODELS = [
    ["claude", "Fable 5.2"],
    ["claude", "Opus 5.5"],
    ["claude", "Sonnet 5.5"],
    ["claude", "Haiku 5.5"],
    ["codex", "GPT-6 Astra"],
    ["codex", "GPT-6 Luna"],
    ["codex", "GPT-5.6 Sol"],
    ["codex", "GPT-5.6 Terra"],
    ["codex", "GPT-5.6 Luna"],
    ["grok", "Grok 4.7"],
    ["opencode", "Big Pickle"],
    ["opencode", "GLM 5.3 Flash"],
    ["opencode", "DeepSeek V4.1 Flash"],
    ["opencode", "MiniMax M3.1 Flash"],
    ["opencode", "Nemotron 3 Ultra"],
  ],
  FIRST = { claude: "Opus 5.5", codex: "GPT-6 Astra", grok: "Grok 4.7", opencode: "Big Pickle" };
const EFFORTS = ["Low", "Medium", "High", "Extra high", "Max"],
  PLAIN = Object.fromEntries(
    ["Haiku 5.5", ...MODELS.filter((m) => m[0] === "opencode").map((m) => m[1])].map((n) => [n, 1]),
  );
/* A lucide icon icons.js lacks. */
ICONS.zap = '<path d="M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z"/>';
/* The app's own two, with their names (providers.ts) and icons (ProvidersPage.tsx); the third is the tooltip. */
const ACCESS = {
  auto: ["shield-check", "Auto", "Runs routine actions, asks only for risky ones."],
  full: ["zap", "Full access", "Edits and runs anything without asking."],
};
const box = () => cur().id ?? cur().key,
  choice = () => (U.picks[box()] ??= { by: who()?.by ?? "claude", m: FIRST[who()?.by ?? "claude"], e: 2 });
/* The composer. Its frame is made once for each chat, so what is being written survives every redraw. */
const SKILLS = ["Summarize the thread", "Translate", "Remind me", "Tidy a folder"],
  /* What / does in the chat itself, before the skills. */
  COMMANDS = [
    ["search", "Find in chat", "find"],
    ["plus", "New session", "new"],
    ["cpu", "Change the model", "model"],
  ];
function sheet() {
  // what + opens, and what @ and / find as you type
  const m = U.menu;
  if (!m) return [];
  const q = m.q.toLowerCase(),
    hit = (s) => s.toLowerCase().includes(q);
  if (m.k === "+")
    return [
      ["paperclip", "Files and folders", "files"],
      ["globe", "A page from the browser", "page"],
      ["at-sign", "Mention", "@"],
      ["sparkles", "Use a skill", "/"],
      ["plug", "Connect an app", "app"],
    ].map(([i, n, k]) => ({ h: ic(i), n, a: `data-add="${k}"` }));
  if (m.k === "@")
    return [
      ...bag(U.ws)
        .bots.filter((b) => hit(b.name))
        .slice(0, 5)
        .map((b) => ({ h: face(b, 20), n: b.name, a: `data-at-name="${esc(b.name)}"` })),
      ...bag(U.ws)
        .sessions.filter((y) => hit(y.name))
        .slice(0, 5)
        .map((y) => ({ h: mark(y), n: y.name, a: `data-at-name="${esc(y.name)}"` })),
      ...Object.keys(FILES)
        .filter(hit)
        .slice(0, 5)
        .map((n) => ({ h: doc16(n), n: bare(n), s: FILES[n].folder, a: `data-at-file="${esc(n)}"` })),
    ];
  return [
    ...COMMANDS.filter(([, n, k]) => hit(n) && (k !== "find" || who())).map(([i, n, k]) => ({ h: ic(i), n, a: `data-add="${k}"` })),
    ...SKILLS.filter(hit).map((n) => ({ h: ic("sparkles"), n, a: `data-skill="${n}"` })),
  ];
}
/* What runs beside the chat shows on the tray under the composer, next to where it runs, and only while it does.
   A subagent is working, waits for you, failed or is done; the chip shows one light, the worst there is, and its popover says whose.
   Each slot keeps one rule in every state: the name when there is one, else "Subagents" or "Processes". */
const STATE = { ask: "Waits for you", stop: "Failed", work: "Working", done: "Done" },
  state = (h) => h.w ?? "work",
  light = (w) => (w === "done" ? `<span class="done" role="img" aria-label="Done">${ic("check", 13)}</span>` : sign(w, STATE[w]));
function shelf(r) {
  const one = (k, n, icon, name, many, end = "", i0 = 0) =>
    !n
      ? ""
      : chip(
          `data-k="${k}" ${n === 1 ? `data-run="${k}:${i0}"` : `data-pop="running" data-of="${k}" aria-haspopup="menu" aria-expanded="${U.pop === "running" && U.of === k}"`}`,
          `${icon}<b>${n === 1 ? esc(name) : many}</b>${end}`,
          { look: "soft" },
        );
  const h = r.helpers.filter((x) => state(x) !== "done");
  return (
    one(
      "helpers",
      h.length,
      `<span class="stack">${[...new Set(h.map((x) => x.by))].map((b) => logo(b, 14)).join("")}</span>`,
      h[0]?.name,
      "Subagents",
      light(["stop", "ask", "work"].find((w) => h.some((x) => state(x) === w)) ?? "work"),
      r.helpers.indexOf(h[0]),
    ) + one("procs", r.procs.length, thing("shell", 15), r.procs[0], "Processes")
  );
}
function compose(host, x) {
  if (!host) return;
  const key = box();
  if (host._for !== key || !$(".composer", host)) {
    host._h = null;
    host._for = key;
    host.innerHTML = `<div class="writer"><div class="above"></div><form class="composer"><div class="write"><div class="atts"></div><div class="grow"><textarea rows="1" aria-label="Message"></textarea></div><div class="tools"></div></div><div class="under"></div></form></div>`;
    const t = $("textarea", host);
    t.value = U.drafts[key] ?? "";
    $(".composer", host).dataset.full = !!t.value.trim();
    grow(true);
  }
  const f = $(".composer", host),
    t = $("textarea", f),
    c = choice(),
    at = U.atts[key] ?? [],
    busy = x?.what === "work";
  /* As the app has it (Composer.tsx): a long name leaves the plain message line rather than crowd it. Who works is the bot or the agent, never the title. */
  t.placeholder = !x
    ? "Ask anything…"
    : x.what === "ask"
      ? `Answer${x.name.length > 24 ? "" : ` ${x.name}`} above, or write here`
      : busy
        ? `${x.kind === "bot" ? x.name : BY[x.by]} is working…`
        : `Message${x.name.length > 24 ? "" : ` ${x.name}`}…`;
  f.dataset.full = !!t.value.trim() || !!at.length;
  put(
    $(".atts", f),
    at
      .map((a, i) =>
        a.img
          ? `<span class="att" data-img data-k="${esc(a.file)}"><img src="${a.img}" alt="${esc(a.file)}"><button type="button" class="swap" data-unatt="${i}" aria-label="Remove">${ic("x", 13)}</button></span>`
          : `<span class="att ${a.quote ? "q" : ""}"><button type="button" class="swap" data-unatt="${i}" aria-label="Remove">${a.quote ? ic("text-quote", 14) : doc16(a.file)}${ic("x", 13)}</button><b>${esc(a.quote ?? bare(a.file))}</b></span>`,
      )
      .join(""),
  );
  const a = ACCESS[U.access],
    stop = busy && !f.dataset.full.includes("true");
  put(
    $(".tools", f),
    `${btn("plus", "plus", "Add", `data-plus aria-expanded="${U.menu?.k === "+"}"`, 17)}${chip(`data-pop="access" aria-haspopup="menu" aria-expanded="${U.pop === "access"}" data-v="${U.access}"`, `${ic(a[0], 15)}<b>${a[1]}</b>`, { look: "soft" })}<span class="gap"></span>${chip(`data-pop="model" data-of="chat.model" aria-haspopup="dialog" aria-expanded="${U.pop === "model" && U.of === "chat.model"}" aria-label="Model and effort" title="${BY[c.by]} ${c.m}"`, `${logo(c.by, 14)}<b>${c.m}</b>${PLAIN[c.m] ? "" : `<span>${EFFORTS[c.e]}</span>`}${ic("chevron-down", 13)}`)}<button class="send" ${stop ? 'type="button" data-act="halt" aria-label="Stop" title="Stop"' : 'aria-label="Send"'}>${stop ? '<i class="halt"></i>' : ic("arrow-up", 17)}</button>`,
  );
  const r = x && U.runs[x.id],
    apps = Object.keys(U.apps).filter((k) => U.apps[k]),
    /* An open session shows the machine it really runs on; a new one, the machine picked for it. */
    mac = (x && typeof sysMac === "function" && sysMac(x)?.n) || U.machine,
    on = ic(PX().machines.find((m) => m.n === mac)?.ico ?? "server", 14);
  put(
    $(".under", f),
    `${x ? chip(`data-k="on" title="It works on ${esc(mac)}"`, `${on}<b>${esc(mac)}</b>`, { look: "soft", tag: "span" }) : chip(`data-k="on" data-pop="machine" aria-haspopup="menu" aria-expanded="${U.pop === "machine"}" title="Where it works"`, `${on}<b>${U.machine}</b>`, { look: "soft" })}${r ? shelf(r) : ""}<span class="gap"></span>${chip(`data-k="apps" data-pop="apps" aria-haspopup="menu" aria-expanded="${U.pop === "apps"}" ${apps.length ? 'aria-label="Connectors" title="Connectors"' : ""}`, apps.length ? apps.map((k) => `<img src="${APPS[k]}" alt="${k}" height="13">`).join("") : `${ic("plug", 14)}<b>Connect an app</b>`, { look: "soft", c: "apps" })}`,
    key,
  );
  const l = sheet(),
    up = $(".above", host);
  if (U.menu) U.menu.at = Math.max(0, Math.min(U.menu.at, l.length - 1));
  put(
    up,
    l.length
      ? `<div class="sheet pop" role="listbox" data-k="${U.menu.k}"><div class="scroll" data-fade>${l.map((r, i) => mi(`${r.a} ${i === U.menu.at ? "data-at" : ""}`, r.h, r.n, { s: r.s })).join("")}</div></div>`
      : "",
  );
  const sh = $(".sheet", up);
  if (sh) {
    const g = $(".grow", f),
      coming = Math.max(0, parseFloat(g.style.height) - g.offsetHeight || 0);
    sh.style.maxHeight =
      Math.max(120, f.getBoundingClientRect().top - coming - $("#win").getBoundingClientRect().top - 20) + "px";
    $("[data-at]", sh)?.scrollIntoView({ block: "nearest" });
  }
  glide(sh);
  window.sysRow?.(host, x);
  /* Measured while a blocked chat hid it: measure again now that it shows. */
  if (t._late && t.offsetParent) grow(true);
}
/* A new line opens the box instead of making it jump: the text is laid out at once, the box follows it. */
function grow(now) {
  const t = $(".composer textarea");
  if (!t) return;
  /* Hidden (a blocked chat), it has no height to measure: wait until it shows. */
  t._late = !t.offsetParent;
  if (t._late) return;
  const g = t.parentElement,
    max = 200,
    from = g.offsetHeight;
  t.style.height = "auto";
  const h = Math.min(t.scrollHeight, max);
  t.style.height = h + "px";
  t.style.overflowY = t.scrollHeight > max ? "auto" : "hidden";
  if (now) g.style.transition = "none";
  else g.style.height = from + "px";
  void g.offsetHeight;
  g.style.height = h + "px";
  if (now) {
    void g.offsetHeight;
    g.style.transition = "";
  }
}
function typed(t) {
  const k = box();
  U.drafts[k] = t.value;
  grow();
  const m = /(^|\s)([@/])([^\s@/]*)$/.exec(t.value.slice(0, t.selectionStart)),
    had = U.menu;
  U.menu = m ? { k: m[2], q: m[3], at: had?.k === m[2] && had.q === m[3] ? had.at : 0, typed: true } : null;
  if (U.pop) shut();
  draw();
}
function insert(s) {
  const t = $(".composer textarea"),
    p = t.selectionStart,
    a = t.value.slice(0, p).replace(U.menu?.typed ? /[@/][^\s@/]*$/ : /$^/, ""),
    b = t.value.slice(p);
  t.value = a + s + b;
  t.focus();
  t.selectionStart = t.selectionEnd = (a + s).length;
  U.drafts[box()] = t.value;
  U.menu = null;
  grow();
}
function attach(a) {
  const l = (U.atts[box()] ??= []);
  if (!l.some((o) => o.file === a.file && o.quote === a.quote)) l.push(a);
}
function added(d) {
  // a row of the sheet
  if (d.add) {
    const t = $(".composer textarea");
    if (d.add === "@" || d.add === "/") {
      t.focus();
      insert((/\S$/.test(t.value.slice(0, t.selectionStart)) ? " " : "") + d.add);
      return typed(t);
    }
    if (d.add === "find" || d.add === "new" || d.add === "model") {
      insert("");
      if (d.add === "find") return chFindOpen();
      if (d.add === "new") return ACT.tab();
      U.pop = "model";
      U.of = "chat.model";
      from = $('.tools [data-pop="model"]').getBoundingClientRect();
      return;
    }
    U.menu = null;
    if (d.add === "files") U.menu = { k: "@", q: ".", at: 0 };
    else if (d.add === "page") open(page());
    else {
      U.pop = "apps";
      from = $('.under [data-pop="apps"]').getBoundingClientRect();
    }
  } else if (d.atName) insert(`@${d.atName} `);
  else if (d.atFile) {
    insert("");
    attach({ file: d.atFile });
  } else if (d.skill) insert(`/${d.skill} `);
}
/* The one model picker, for whatever U.of names: this chat ("chat.model", with its effort) or any value that holds a model's name.
   A field opens it with modelOf(key, label), as it would open a plain select with pickOf(). */
back["chat.model"] = [() => choice().m, () => {}];
const modelOf = (k, label) => {
  const n = val(k) ?? "";
  return `<button type="button" class="bt" data-pop="model" data-of="${k}" aria-haspopup="dialog" aria-label="${esc(label)}, ${esc(n)}" aria-expanded="${U.pop === "model" && U.of === k}">${logo(MODELS.find((m) => m[1] === n)?.[0] ?? "claude", 14)}<b>${esc(n)}</b>${ic("chevron-down", 13)}</button>`;
};
/* Five models and a half, so the list is seen to go on; the search and the effort stay put around it. */
function models() {
  const c = choice(),
    q = U.q.trim().toLowerCase(),
    hit = ([by, n]) => q.split(/\s+/).every((w) => (n + " " + BY[by]).toLowerCase().includes(w)),
    l = MODELS.filter(hit),
    no = !!PLAIN[c.m],
    chat = U.of === "chat.model",
    now = val(U.of);
  U.at = Math.max(0, Math.min(U.at, l.length - 1));
  return `${findBox("data-q", "Search models", U.q, { top: true })}<div class="scroll" data-fade>${l.map(([by, n, s], i) => mi(`${chat ? `data-model="${n}" data-by="${by}"` : `data-set="${U.of}" data-v="${n}"`} data-k="${n}" ${i === U.at && (q || U.keys) ? "data-at" : ""}`, logo(by), n, { s, on: now === n })).join("") || `<p class="nil">No model is called that</p>`}</div>${chat ? effortOf(c, no) : ""}`;
}
const effortOf = (c, no) =>
  `<div class="effort" ${no ? 'data-no="yes"' : ""}><div><span>Effort</span><b>${no ? "Fixed" : EFFORTS[c.e]}</b></div><div class="dial" role="slider" tabindex="${no ? -1 : 0}" aria-label="Effort" aria-valuemin="0" aria-valuemax="4" aria-valuenow="${c.e}" aria-valuetext="${EFFORTS[c.e]}" style="--e:${c.e}"><i></i>${EFFORTS.map(() => "<u></u>").join("")}<s></s></div></div>`;
/* The effort dial: click, drag or the arrows. Only the dial moves, so it glides. */
function effort(n) {
  const c = choice();
  n = Math.max(0, Math.min(4, n));
  if (n === c.e || PLAIN[c.m]) return;
  c.e = n;
  const f = $("#over .float:not(.out)"),
    d = $(".dial", f);
  d.style.setProperty("--e", n);
  d.setAttribute("aria-valuenow", n);
  d.setAttribute("aria-valuetext", EFFORTS[n]);
  $(".effort b", f).textContent = EFFORTS[n];
  f._h = models();
  draw();
}
let dialing;
const aim = (e) => {
  const r = dialing.getBoundingClientRect();
  effort(Math.round(((e.clientX - r.left - 11) / (r.width - 22)) * 4));
};
document.addEventListener("pointerdown", (e) => {
  const d = e.target.closest(".dial");
  if (d) {
    dialing = d;
    aim(e);
  }
});
document.addEventListener("pointermove", (e) => dialing && aim(e));
document.addEventListener("pointerup", () => (dialing = null));
Object.assign(ABOVE, { access: 1, running: 1, machine: 1, apps: 1 });
/* Up from the composer, down from a field. */
Object.defineProperty(ABOVE, "model", { get: () => U.of === "chat.model" });
Object.assign(RIGHT, { model: 1, apps: 1 });
Object.assign(POPS, {
  model: models,
  access: () =>
    Object.entries(ACCESS)
      .map(
        ([k, [i, n, s]]) =>
          mi(`data-access="${k}" data-tip="${s}"`, i, n, { on: U.access === k, z: 16 }),
      )
      .join(""),
  running: () => {
    const r = U.runs[who()?.id];
    return (r?.[U.of] ?? [])
      .map(
        (h, i) =>
          mi(`data-run="${U.of}:${i}"`, U.of === "procs" ? thing("shell") : logo(h.by), h.name ?? h, {
            end: U.of === "procs" ? "" : light(state(h)),
          }),
      )
      .join("");
  },
  machine: () =>
    PX()
      .machines.map((m) => [m.n, m.ico])
      .map(([n, i]) => {
        /* A machine that is off can't take the session: it shows, with how long it has been off, and does nothing. */
        const off = window.sysOff?.(n);
        return off
          ? mi(`aria-disabled="true" data-off`, i, n, { end: `<span class="offt">${esc(off)}</span>` })
          : mi(`data-machine="${n}"`, i, n, { on: U.machine === n });
      })
      .join(""),
  apps: () =>
    Object.keys(U.apps)
      .map((k) => mi(`data-app="${k}"`, `<img src="${APPS[k]}" height="14" alt="">`, k, { on: U.apps[k] }))
      .join("") +
    "<hr>" +
    mi('data-act="accounts"', "plus", "Connect another"),
});

/* A picture pasted or dropped on the composer comes along as a picture: a thumbnail you can take back, then in your message. */
function comPics(list) {
  const l = [...(list ?? [])].filter((f) => f.type?.startsWith("image/"));
  if (!l.length) return false;
  for (const f of l) {
    const r = new FileReader();
    r.onload = () => {
      attach({ file: f.name && f.name !== "image.png" ? f.name : `Pasted image ${(U.atts[box()]?.length ?? 0) + 1}.png`, img: r.result });
      draw();
      $(".composer textarea")?.focus();
    };
    r.readAsDataURL(f);
  }
  return true;
}
document.addEventListener("paste", (e) => {
  if (e.target.closest?.(".composer") && comPics(e.clipboardData?.files)) e.preventDefault();
});
document.addEventListener("dragover", (e) => {
  if (e.target.closest?.(".writer") && [...(e.dataTransfer?.items ?? [])].some((i) => i.type.startsWith("image/"))) e.preventDefault();
});
document.addEventListener("drop", (e) => {
  if (e.target.closest?.(".writer") && comPics(e.dataTransfer?.files)) e.preventDefault();
});
