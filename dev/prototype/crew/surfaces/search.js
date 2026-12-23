// PROTOTYPE, throwaway. The one search: chats (by name and by what was said in them), files, routines, services, settings,
// workspaces and commands. It is the popover "find": the sidebar's Search field and ⌘K open it (ACT.find), this draws it,
// and Enter or a click opens the real thing: the session at the line found, the file in the panel, the routine, the page.

/* Case and accents do not count, and every word typed has to be there. */
const srFold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/* How well a text answers the words: 0 it starts with them, 1 a word of it does, 2 they are inside it, 3 all are, somewhere; -1 not. */
function srScore(t, words, whole) {
  const f = srFold(t ?? "");
  if (!f || !words.every((w) => f.includes(w))) return -1;
  if (f.startsWith(whole)) return 0;
  if (f.includes(" " + whole) || f.includes("(" + whole)) return 1;
  return f.includes(whole) ? 2 : 3;
}
/* The same, for a thing found by its name or, less well, by what goes with it (a file's folder, a command's other words). */
const srAny = (words, whole, n, more) => {
  const s = srScore(n, words, whole);
  return s >= 0 ? s : srScore(more, words, whole) >= 0 ? 3 : -1;
};
/* Of many texts, the one that answers best: a word that starts with what is typed before one that has it inside.
   As a score it comes after every name hit: 4 at a word's start, 5 inside a word, 6 scattered. */
function srBest(l, words, whole) {
  let t = "",
    s = -1;
  for (const x of l) {
    const v = srScore(x, words, whole);
    if (v >= 0 && (s < 0 || v < s)) [t, s] = [x, v];
    if (s >= 0 && s <= 1) break;
  }
  return s < 0 ? null : { t, s: 4 + Math.max(0, s - 1) };
}
/* A text with what matched marked; the folded text keeps a map back to the characters it came from. */
function srMarks(t, words) {
  const ch = [...t],
    at = [];
  let f = "";
  ch.forEach((c, i) => {
    const x = srFold(c);
    for (let u = 0; u < x.length; u++) at.push(i);
    f += x;
  });
  const on = ch.map(() => false);
  for (const w of words)
    for (let k = f.indexOf(w); k >= 0 && w; k = f.indexOf(w, k + w.length))
      for (let j = k; j < k + w.length; j++) on[at[j]] = true;
  let out = "",
    open = false;
  ch.forEach((c, i) => {
    if (on[i] !== open) {
      out += on[i] ? "<mark>" : "</mark>";
      open = on[i];
    }
    out += esc(c);
  });
  return out + (open ? "</mark>" : "");
}
/* The line a search found, from a little before the first word, so the word is never cut off at the end. */
function srSnip(t, words) {
  const s = t.replace(/\s+/g, " ").trim(),
    ch = [...s],
    f = ch.map((c) => srFold(c)),
    at = f.join("").indexOf(words[0]);
  let i = 0;
  for (let n = 0; i < ch.length && n + f[i].length <= at; i++) n += f[i].length;
  let from = Math.max(0, i - 28);
  if (from > 0) {
    const sp = ch.indexOf(" ", from);
    from = sp >= 0 && sp < i ? sp + 1 : from;
  }
  return (from > 0 ? "…" : "") + srMarks(ch.slice(from, from + 200).join(""), words);
}
/* What a chat says, in its order: every string a message shows, not its ids. */
const SR_SKIP = new Set(["id", "k", "key", "by", "pick", "role", "of", "src", "url"]);
function srSaid(m, out = []) {
  if (typeof m === "string") out.push(m);
  else if (Array.isArray(m)) m.forEach((x) => srSaid(x, out));
  else if (m && typeof m === "object") for (const k in m) if (!SR_SKIP.has(k)) srSaid(m[k], out);
  return out;
}
const srTalk = (x) => (typeof msgs === "function" ? msgs(x) : (x.msgs ?? []));
/* How long ago, in minutes, from the short age a chat carries ("now", "4m", "1h", "3d", "2w"). */
const srAge = (a = "") => {
  const n = parseFloat(a) || 0;
  return a === "now" ? 0 : n * ({ m: 1, h: 60, d: 1440, w: 10080 }[a.slice(-1)] ?? 1);
};

/* Settings: each page and every setting on it, read from the pages themselves, once each time the search opens. */
let srPrefs = null;
const srIndex = () => (srPrefs ??= typeof index === "function" ? index() : []);

/* Commands: what the app can do from anywhere. Each says the exact action; the ones that flip say which way. */
const srChats = () => {
  if (prefs()) ACT.leave();
  if (U.place !== "chats" && !inLib()) U.place = "chats";
};
const srPanelOn = () => (wide() < 1080 ? U.over : inLib() ? U.libOpen : U.panel);
const srCommands = () => {
  const dark = S.theme === "dark";
  return [
    ["session", "square-pen", "New session", () => ACT.session()],
    ["bot", "bot", "New bot", () => ACT.newBot()],
    ["routine", "routines", "New routine", () => ACT.routine()],
    ["service", "layers", "New service", () => ACT.service()],
    ["workspace", "layout-grid", "New workspace", () => ACT.newWorkspace()],
    ["terminal", "square-terminal", "New terminal", () => (srChats(), open(shell()))],
    ["web", "globe", "New browser tab", () => (srChats(), open(page("New page", "")))],
    ["theme", dark ? "sun" : "moon", dark ? "Switch to light mode" : "Switch to dark mode", () => setTheme(dark ? "light" : "dark"), "theme appearance dark light"],
    ["side", "panel-left", U.side && !thin() ? "Hide the sidebar" : "Show the sidebar", () => ACT.side()],
    ["panel", "panel-right", srPanelOn() ? "Hide the right panel" : "Show the right panel", () => ACT.panel()],
    ["library", "library", "Go to Library", () => goPlace("library")],
    ["routines", "routines", "Go to Routines", () => goPlace("routines")],
    ["services", "layers", "Go to Services", () => goPlace("services")],
    ["settings", "settings", "Open settings", () => prefs() || ACT.settings(), "preferences"],
    ["space", "sliders-horizontal", "Workspace settings", () => ACT.space(), "rules folders"],
    ["keys", "keyboard", "Keyboard shortcuts", () => srPage("shortcuts", "Shortcuts"), "keys"],
  ].map(([k, i, n, go, more]) => ({ k, i, n, go, more }));
};
/* Run from here before: offered first, newest first, until the session ends. */
const srRan = [];
const SR_START = ["session", "bot", "routine", "service", "workspace"];

/* Opening what was found */
function srPage(pg, n) {
  if (!prefs()) ACT.settings();
  ACT.hit("", { dataset: { pg, n } });
}
function srChat(x, w, m) {
  go(w.id);
  show(it(x.id));
  if (!m) return;
  /* At the line found: it comes to the middle of the talk and is lit for a moment. */
  later(60, () => {
    const t = $("#view .talk"),
      e = m.id && $(`#view .talk [data-k="${CSS.escape(m.id)}"]`);
    if (!t || !e) return;
    t._end = false;
    e.scrollIntoView({ block: "center" });
    e.dataset.srFound = "";
    setTimeout(() => delete e.dataset.srFound, 1600);
  });
}

/* The rows of the search, built for what is typed; each knows how to open its thing. */
let srRows = [];
function srFind(raw) {
  const q = srFold(raw.trim()),
    words = q.split(/\s+/).filter(Boolean),
    groups = [];
  /* Chats: what needs you first (asks, failed, unread), then the best answer, then this workspace's, then the newest. */
  const chats = [];
  for (const w of q ? D.spaces : [])
    for (const x of [...bag(w.id).bots, ...bag(w.id).sessions]) {
      let s = srScore(x.name, words, q),
        m = null,
        said = "";
      if (s < 0) {
        for (const y of srTalk(x)) {
          const b = srBest(srSaid(y), words, q);
          if (b && (!m || b.s < s)) [m, s, said] = [y, b.s, b.t];
          if (m && s === 4) break;
        }
        if (!m) continue;
      }
      chats.push({ x, w, s, m, said, far: w.id === U.ws ? 0 : 1 });
    }
  if (q) {
    chats.sort((a, b) => wants(b.x) - wants(a.x) || a.s - b.s || a.far - b.far || (rank[a.x.what] ?? 3) - (rank[b.x.what] ?? 3) || srAge(a.x.age) - srAge(b.x.age));
    groups.push([
      "Chats",
      /* The sample data gives a bot of the same name the same talk in every workspace: such a copy is said once, where it is nearest. */
      chats
        .filter((c, i) => !c.m || !chats.slice(0, i).some((d) => d.x.name === c.x.name && d.said === c.said))
        .slice(0, 8)
        .map(({ x, w, s, m, said }) => ({
          o: s,
          h: mark(x),
          n: x.name,
          s: w.id === U.ws ? "" : w.name,
          now: w.id === U.ws && x.id === who()?.id,
          line: m ? srSnip(said, words) : null,
          end: sign(x.what),
          go: () => srChat(x, w, m),
        })),
    ]);
  } else {
    const now = who()?.id,
      l = items()
        .filter((x) => x.id !== now)
        .sort((a, b) => wants(b) - wants(a) || (rank[a.what] ?? 3) - (rank[b.what] ?? 3) || srAge(a.age) - srAge(b.age))
        .slice(0, 5);
    /* The same row as a chat found by its name: the name alone, on one line. */
    groups.push(["Recent", l.map((x) => ({ h: mark(x), n: x.name, end: sign(x.what), go: () => srChat(x, space()) }))]);
  }
  /* What answers, best first; each row keeps how well it answered (o), to put the best group first. */
  const by = (l, f) =>
    l
      .map((x) => [x, f(x)])
      .filter(([, s]) => s >= 0)
      .sort((a, b) => a[1] - b[1])
      .map(([x, o]) => Object.assign([x], { o }));
  if (q) {
    /* Files by name and folder, or, less well, by what is written in them. */
    const inside = (n) => srBest(srSaid([FILES[n].blocks?.map((b) => b.x), FILES[n].cols, FILES[n].rows]), words, q);
    groups.push([
      "Files",
      by(Object.keys(FILES), (n) => (srAny(words, q, n, `${FILES[n].folder} ${n}`) + 1 || (inside(n)?.s ?? -1) + 1) - 1)
        .slice(0, 5)
        .map(({ 0: n, o }) => ({ o, h: doc16(n), n, s: FILES[n].folder, line: o >= 4 ? srSnip(inside(n).t, words) : null, go: () => (srChats(), open(file(n))) })),
    ]);
    const h = home(),
      place = (k, l, icon) =>
        by(l, (r) => srScore(r.name, words, q))
          .slice(0, 4)
          .map(({ 0: r, o }) => {
            const was = U.place;
            U.place = k;
            const s = about[k]?.(r) ?? "";
            U.place = was;
            return { o, h: thing(icon), n: r.name || "Untitled", s, end: r.bad ? sign("stop") : "", go: () => (goPlace(k), (U.sel[k + U.ws] = r.id)) };
          });
    groups.push(["Routines", place("routines", h.routines, "routine")]);
    groups.push(["Services", place("services", h.services, "service")]);
    const pages = Object.fromEntries(PREFS.flat().map(([k, , t]) => [k, t]));
    groups.push([
      "Settings",
      by(srIndex(), ([n]) => srScore(n, words, q))
        .slice(0, 5)
        .map(({ 0: [n, k, i, pg], o }) => ({ o, h: ic(i), n, s: pg ? "" : pages[k], go: () => srPage(k, n) })),
    ]);
    groups.push([
      "Workspaces",
      by(D.spaces, (w) => srScore(w.name, words, q))
        .slice(0, 4)
        .map(({ 0: w, o }) => ({ o, h: tile(w, 20), n: w.name, end: w.what === "ask" && w.id !== U.ws ? sign("ask") : "", go: () => (go(w.id), prefs() && (U.page = null)) })),
    ]);
  }
  const all = srCommands(),
    cmds = q
      ? by(all, (c) => srAny(words, q, c.n, `${c.n} ${c.more ?? ""}`))
          .slice(0, 6)
          .map(({ 0: c, o }) => ({ ...c, o }))
      : [...new Set([...srRan, ...SR_START])].map((k) => all.find((c) => c.k === k)).filter(Boolean).slice(0, 5);
  groups.push([
    "Commands",
    cmds.map((c) => ({
      o: c.o,
      h: ic(c.i),
      n: c.n,
      go: () => {
        srRan.splice(0, srRan.length, ...[c.k, ...srRan.filter((k) => k !== c.k)].slice(0, 5));
        c.go();
      },
    })),
  ]);
  /* The group that answers best comes first: a routine found by its name before a chat that only mentions it. */
  const best = (g) => Math.min(...g[1].map((r) => r.o ?? 9));
  return groups.filter((g) => g[1].length).sort((a, b) => (q ? best(a) - best(b) : 0));
}
/* The popover: the field, the groups, and, for what is typed, a session that starts with it. */
function srDraw() {
  if (!U.q.trim()) srPrefs = null;
  const groups = srFind(U.q),
    q = U.q.trim();
  srRows = groups.flatMap((g) => g[1]);
  const n = srRows.length + (q ? 1 : 0);
  U.at = Math.max(0, Math.min(U.at, n - 1));
  let k = 0;
  const row = (r) => {
    const a = `data-act="findGo" data-r="${k}" ${k === U.at ? "data-at" : ""} ${r.now ? "data-now" : ""}`;
    k++;
    return r.line ? miTwo(a, r.h, r.n, r.line, { s: r.s, end: r.end }) : mi(a, r.h, r.n, { s: r.s, end: r.end || undefined });
  };
  const body = groups.map(([h, l]) => `${hd(esc(h))}${l.map(row).join("")}`).join(""),
    none = q && !groups.length ? `<p class="srnone">No matches</p>` : "",
    start = q ? `${groups.length ? "<hr>" : ""}${mi(`data-act="start" ${k === U.at ? "data-at" : ""}`, ic("square-pen"), `Start a session with “${q}”`)}` : "";
  return `${findBox("data-q", "Search or start a session", U.q, { top: true })}${btn("findShut", "x", "Close", 'data-sr-x', 16)}<div class="scroll" data-fade>${none}${body}${start}</div>`;
}
Object.assign(POPS, { find: srDraw });
Object.assign(ACT, {
  findGo(q, b) {
    srRows[+b.dataset.r]?.go();
  },
  /* The X: the click has already closed it. */
  findShut() {},
});
/* Ctrl+N and Ctrl+P move through the results like the arrows, as in the app. */
document.addEventListener(
  "keydown",
  (e) => {
    const k = e.key.toLowerCase();
    if (U.pop !== "find" || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !["n", "p"].includes(k)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const n = $$("#over .item").length;
    if (!n) return;
    U.at = (U.at + (k === "n" ? 1 : -1) + n) % n;
    draw();
  },
  true,
);
