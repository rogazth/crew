// PROTOTYPE, throwaway. The kit: the pieces every surface draws with. A new piece is added here, not drawn on a screen.
// Plain scripts share one scope. Load order: kit, app (state, patch, shell, values), surfaces, then app events, tip and boot.
const $ = (q, r = document) => r.querySelector(q),
  $$ = (q, r = document) => [...r.querySelectorAll(q)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ic = (n, z = 16) =>
  `<svg width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const CREW = `<svg viewBox="22 29 57 45" aria-hidden="true"><rect x="24.5" y="36.5" width="15" height="29" rx="7.5" fill="#89BBFB"/><rect x="41.5" y="31" width="19" height="40" rx="9.5" fill="#F9A964"/><rect x="62.5" y="36.5" width="15" height="29" rx="7.5" fill="#84D487"/>${[
  [29.5, 46, 2.7, 4.8],
  [35.6, 46, 2.7, 4.8],
  [45.6, 42, 3.4, 6.2],
  [53.5, 42, 3.4, 6.2],
  [64, 46, 2.7, 4.8],
  [70.2, 46, 2.7, 4.8],
]
  .map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" fill="#0F172A"/>`)
  .join("")}</svg>`;
/* Marks: people, bots, workspaces, apps */
const initials = (n) => {
  const p = n.trim().split(/\s+/),
    f = (s) => [...s][0]?.toUpperCase() ?? "";
  return p.length > 1 ? f(p[0]) + f(p.at(-1)) : f(p[0]);
};
/* A workspace: its picture when it has one (w.img), else the house, Crew's mark or its initials. */
const tile = (w, z = 30) =>
  w.img
    ? `<span class="tile" data-img style="--z:${z}px"><img src="${esc(w.img)}" alt="" draggable="false"></span>`
    : `<span class="tile" style="--z:${z}px" ${w.mark ? "data-mark" : ""}>${w.home ? ic("house", Math.round(z * 0.54)) : w.mark ? CREW : esc(initials(w.name))}</span>`;
const face = (x, z) =>
  `<img class="face" src="${FACES[x.face][x.what === "work" ? 1 : 0]}" width="${z}" height="${z}" alt="" draggable="false">`;
const mark = (x, z = 20) =>
    x.kind === "bot"
      ? face(x, z)
      : x.by === "grok"
        ? `<i class="mk ink" style="--m:url('${MARKS.grok}')"></i>`
        : `<img class="mk" data-by="${x.by}" src="${MARKS[x.by]}" alt="" draggable="false">`,
  logo = (by, z = 15) =>
    by === "grok"
      ? `<i class="mk ink" style="--m:url('${MARKS.grok}')"></i>`
      : `<img src="${MARKS[by]}" width="${z}" height="${z}" alt="">`;
const spin = `<svg class="spin" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" role="img" aria-label="Working"><circle cx="7" cy="7" r="5.4" opacity=".22"/><path d="M7 1.6A5.4 5.4 0 0 1 12.4 7"/></svg>`;
/* A light only for what wants the person: blue asks, red stopped. New is said by the name, darker. */
const sign = (w, label = say[w]) =>
  !w || w === "new"
    ? ""
    : w === "work"
      ? spin
      : `<span class="dot" data-w="${w}" role="img" aria-label="${esc(label)}"></span>`;
/* Files and things, drawn solid */
const KINDS = {
    md: ["doc", "#2f8df5"],
    xlsx: ["sheet", "#22a06b"],
    svg: ["image", "#e0559a"],
    png: ["image", "#e0559a"],
    jpg: ["image", "#e0559a"],
    pdf: ["doc", "#e5533d"],
    tsx: ["code", "#7a6ff0"],
    json: ["code", "#8a8f98"],
  },
  kindOf = (n) => KINDS[n.split(".").pop()] ?? ["doc", "#8a8f98"],
  bare = (n) => n;
const GLYPH = {
  doc: '<path d="M5.6 8.2h4.8M5.6 10.6h3.2"/>',
  sheet: '<path d="M5.4 7.6h5.2v4H5.4zM8 7.6v4M5.4 9.6h5.2"/>',
  image: '<path d="m5.2 11.6 2-2.4 1.5 1.6.9-.9 1.3 1.7"/>',
  code: '<path d="m6.8 8.2-1.4 1.4 1.4 1.4M9.2 8.2l1.4 1.4-1.4 1.4"/>',
};
const doc16 = (n, z = 16) => {
  const [k, c] = kindOf(n);
  return `<svg class="kind" width="${z}" height="${z}" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.2C3 2 3.9 1.2 5 1.2h4.2L13 5v7.8c0 1.2-.9 2-2 2H5c-1.1 0-2-.8-2-2z" fill="${c}"/><path d="M9.2 1.2 13 5h-2.6c-.7 0-1.2-.5-1.2-1.2z" fill="#fff" opacity=".45"/><g fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">${GLYPH[k]}</g></svg>`;
};
const folder16 = (z = 16) =>
  `<svg class="kind" width="${z}" height="${z}" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 4.2c0-.9.7-1.6 1.6-1.6h2.7c.5 0 .9.2 1.2.5l.9 1h4.8c.9 0 1.6.7 1.6 1.6v1H1.6z" fill="#2c9cf2"/><path d="M1.4 6.6c0-.5.4-.9.9-.9h11.4c.5 0 .9.4.9.9l-.5 5.4c-.1.8-.8 1.4-1.6 1.4H3.5c-.8 0-1.5-.6-1.6-1.4z" fill="#59bbfb"/></svg>`;
/* The objects of the app, drawn as the files are: solid, with a lighter piece in front. Things have colour; places and actions are lines. */
const obj = (z, h) => `<svg class="kind" width="${z}" height="${z}" viewBox="0 0 16 16" aria-hidden="true">${h}</svg>`;
const THINGS = {
  web: '<circle cx="8" cy="8" r="6.8" fill="#2f8df5"/><path d="M1.5 6.2A6.8 6.8 0 0 1 14.5 6.2C12.6 7.3 10.4 7.9 8 7.9S3.4 7.3 1.5 6.2z" fill="#fff" opacity=".3"/><g fill="none" stroke="#fff" stroke-width="1"><ellipse cx="8" cy="8" rx="2.9" ry="6.8"/><path d="M1.3 8h13.4"/></g>',
  shell:
    '<rect x="1.2" y="2" width="13.6" height="12" rx="2.6" fill="#3b3f4a"/><path d="M1.2 4.6A2.6 2.6 0 0 1 3.8 2h8.4a2.6 2.6 0 0 1 2.6 2.6v.6H1.2z" fill="#fff" opacity=".28"/><path d="m4.2 7.6 1.9 1.6-1.9 1.6M8.2 11h3.2" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>',
  routine:
    '<rect x="1.4" y="1.8" width="13.2" height="12.8" rx="2.8" fill="#f08a3c"/><path d="M1.4 5.6v-1a2.8 2.8 0 0 1 2.8-2.8h7.6a2.8 2.8 0 0 1 2.8 2.8v1z" fill="#fff" opacity=".38"/><path d="M8 7.6v2.5l1.8 1.1" fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
  service:
    '<rect x="1.4" y="8" width="13.2" height="6.2" rx="2" fill="#6f63ea"/><rect x="1.4" y="1.8" width="13.2" height="6.2" rx="2" fill="#a59dfa"/><path d="M4 4.9h.01M4 11.1h.01" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><path d="M8.4 4.9h3.4M8.4 11.1h3.4" stroke="#fff" stroke-width="1.1" stroke-linecap="round" opacity=".85"/>',
};
const thing = (n, z = 16) => obj(z, THINGS[n]);
/* An app's mark. The ones drawn in black turn light on a dark page (kit.css, data-mono). */
const MONO = ["GitHub", "Wix", "Vercel", "Tailscale", "Linear", "Sentry"];
const app = (n) => (APPS[n] ? `<img src="${APPS[n]}" height="16" alt="" ${MONO.includes(n) ? "data-mono" : ""}>` : `<b>${n[0]}</b>`);
const money = (n) => (typeof n === "number" ? n.toLocaleString("en-US") : n);
const optIcon = (i, z = 14) => (!i ? "" : i.startsWith("<") ? i : ic(i, z));
/* Controls (B4a): every button, chip, menu item, row, switch, choice and search field. Sizes come from the tokens
   in kit.css "Controls (B4a)": two heights (sm 28, md 32), one radius each. Nothing here asks where it is drawn. */
/* A square icon button, 28. */
const btn = (act, icon, label, x = "", z = 16) =>
  `<button type="button" class="sq" data-act="${act}" aria-label="${label}" title="${label}" ${x}>${ic(icon, z)}</button>`;
/* A button with words. k: "" raised (the default), "main" filled (one a view), "quiet" text only.
   sm: 28 instead of 32. tone: "bad" (red words, only while confirming what can't come back) or "info". tag: "span" inside another button. */
const bt = (a, label, o = {}) => {
  const t = o.tag || "button";
  return `<${t} ${t === "button" ? 'type="button"' : ""} class="bt ${o.c ?? ""}" ${o.k ? `data-bt="${o.k}"` : ""} ${o.sm ? 'data-z="sm"' : ""} ${o.tone ? `data-tone="${o.tone}"` : ""} ${a}>${optIcon(o.icon)}${label}</${t}>`;
};
const press = (act, label, icon = "", x = "", o = {}) => bt(`data-act="${act}" ${x}`, label, { ...o, icon });
/* A chip: something small you can open, or a fact. Its insides are given drawn (icons, a <b> name, a chevron).
   md: 32 instead of 28. look: "" quiet, "soft" quieter words, "raise" on a raised card. tone: "bad". tag: "span" for a fact. */
const chip = (a, inner, o = {}) => {
  const t = o.tag || "button";
  return `<${t} ${t === "button" ? 'type="button"' : ""} class="chip ${o.c ?? ""}" ${o.md ? 'data-z="md"' : ""} ${o.look ? `data-look="${o.look}"` : ""} ${o.tone ? `data-tone="${o.tone}"` : ""} ${a}>${inner}</${t}>`;
};
/* A menu item: lead icon (optional), name, a short fact after it, and one trailing column: the check when on is given, or end. */
const mi = (a, h, n, o = {}) => {
  const radio = o.on !== undefined;
  return `<button type="button" class="item ${o.c ?? ""}" ${a} role="${radio ? "menuitemradio" : "menuitem"}" ${radio ? `aria-checked="${o.on}"` : ""}>${h ? `<span class="lead">${optIcon(h, o.z ?? 15)}</span>` : ""}<b>${esc(n)}</b>${o.s ? `<small>${esc(o.s)}</small>` : ""}${radio || o.end ? `<span class="ok">${o.end ?? (o.on ? ic("check", 14) : "")}</span>` : ""}</button>`;
};
/* A row in a list (sidebar, places, settings and dialog nav, the file tree): lead, name, and a trailing slot when end is given.
   on: the one shown. raw: n is drawn already. */
const rowOf = (a, lead, n, o = {}) =>
  `<button type="button" class="row ${o.c ?? ""}" ${a} ${o.on ? 'aria-current="page"' : ""}>${lead ? `<span class="lead">${lead}</span>` : ""}<b>${o.raw ? n : esc(n)}</b>${o.end === undefined ? "" : `<span class="tail">${o.end}</span>`}</button>`;
/* The quiet "New …" row at the end of a list. */
const addRow = (a, n) => rowOf(a, ic("plus"), n, { c: "more" });
/* A switch for a setting (k), or, with o.on and o.a, for anything else. */
const toggle = (k, label, o = {}) =>
  `<button type="button" class="sw" role="switch" ${k ? `data-sw="${k}"` : ""} ${o.a ?? ""} aria-checked="${o.on ?? !!val(k)}" aria-label="${esc(label)}"><i></i></button>`;
const seg = (k) => {
  const l = OPTS[k](),
    at = l.findIndex((o) => o[0] === val(k));
  return `<span class="seg" role="radiogroup" style="--n:${l.length};--at:${at}"><i></i>${l.map(([v, n, i]) => `<button type="button" role="radio" data-set="${k}" data-v="${esc(v)}" aria-checked="${v === val(k)}">${optIcon(i)}${n}</button>`).join("")}</span>`;
};
/* The same choice with a picture for each: [value, name, picture]. */
const picks = (k, l) =>
  `<div class="picks" style="--n:${l.length}">${l.map(([v, n, pic]) => `<button type="button" data-set="${k}" data-v="${v}" aria-pressed="${val(k) === v}"><span class="shot" data-of="${v}">${pic}</span>${n}</button>`).join("")}</div>`;
const pickOf = (k, label) => {
  const o = OPTS[k]().find((x) => x[0] === val(k)) ?? ["", val(k)];
  return `<button type="button" class="bt" data-pop="sel" data-of="${k}" aria-haspopup="menu" aria-label="${esc(label)}, ${esc(o[1])}" aria-expanded="${U.pop === "sel" && U.of === k}">${optIcon(o[2], 15)}<b>${esc(o[1])}</b>${ic("chevron-down", 13)}</button>`;
};
/* A search field. a: what goes on the input. o.top: at the head of a popover, flat with a line under it. o.lead: another icon. */
const findBox = (a, hint, v = "", o = {}) =>
  `<label class="find" ${o.top ? 'data-z="top"' : ""}>${o.lead ?? ic("search", o.top ? 16 : 15)}<input ${a} placeholder="${esc(hint)}" aria-label="${esc(hint)}" value="${esc(v)}" spellcheck="false"></label>`;
const input = (k, label, x = "", c = "") =>
    `<input class="fld ${c}" data-box="${k}" aria-label="${esc(label)}" value="${esc(val(k) ?? "")}" spellcheck="false" ${x}>`,
  area = (k, label, hint, rows = 3) =>
    `<textarea class="fld" data-box="${k}" rows="${rows}" aria-label="${esc(label)}" placeholder="${esc(hint)}">${esc(val(k) ?? "")}</textarea>`;
/* End of controls (B4a). */
/* Layout */
/* A line in a card: lead, title, a line under it, the control at the end. tall: the control goes under the title.
   body: drawn in place of the title (a rule you type in). go: the whole line opens something. */
const ln = (t, s, ctl = "", o = {}) =>
  `<div class="ln ${o.tall ? "tall" : ""} ${o.c ?? ""}" ${o.k ? `data-k="${o.k}"` : ""} ${o.off ? "data-off" : ""}>${o.go ? `<button type="button" class="hit" ${o.go} aria-label="${esc(t)}"></button>` : ""}${o.lead ? `<span class="box">${o.lead}</span>` : ""}${o.body ?? `<span class="t"><b>${esc(t)}</b>${s ? `<small ${o.bad ? "data-bad" : ""}>${esc(s)}</small>` : ""}</span>`}${ctl}</div>`;
/* Containers (B4b): headings, sections and cards, the page, popovers, the dialog frame, badges, meters, code. */
/* A small heading. Its role says how loud: "" labels a group (in a popover, the panel, a side section), "nav" a group in the sidebar, "head" a page's section. */
const hd = (h, as = "") => `<h2 class="hd" ${as ? `data-as="${as}"` : ""}>${h}</h2>`;
/* The grouped box lines sit in. */
const card = (rows, c = "") => `<div class="card ${c}">${rows.join("")}</div>`;
/* A section: heading, a line under it, then a card of lines (or, with bare, what it is given as it is). side: the narrow kind, for the panel. */
const sec = (h, rows, o = {}) =>
  rows.length
    ? `<section class="sec" ${o.side ? "data-side" : ""}>${h ? hd(h, o.side ? "" : "head") : ""}${o.line ? `<p>${o.line}</p>` : ""}${o.bare ? rows.join("") : card(rows)}${o.after ?? ""}</section>`
    : "";
/* A page in the center, or in the dialog: title, a line, one trailing action, then its sections. */
/* o.raw: h is markup already (a name typed in place), not text to escape. */
const pageOf = (h, line, body, o = {}) =>
  `<div class="scroll page"><div class="pgin ${o.wide ? "wide" : ""}"><header>${o.lead ? `<span class="lead">${o.lead}</span>` : ""}<div><h1>${o.raw ? h : esc(h)}</h1>${line ? `<p>${line}</p>` : ""}</div>${o.right ? `<span class="right">${o.right}</span>` : ""}</header>${body}</div></div>`;
/* The dialog frame: a veil, then the window with its nav and its page. */
const frame = (label) =>
  `<div class="veil"></div><div class="win" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1"><nav></nav><section class="pane"></section></div>`;
/* A dialog's first column: whose it is. pic: its picture, or the button that changes it. name: as it will read; hint while it has none.
   under: what can be done with the picture. */
const idPane = (pic, name, hint = "", under = "") =>
  `<div class="idp"><div class="idpic">${pic}</div><b class="idname" ${name.trim() ? "" : "data-empty"}>${esc(name.trim() || hint)}</b>${under}</div>`;
/* Asks before something that matters, over everything: a question, what it means, Cancel and the answer. Enter answers, Escape or a click
   outside cancels, and focus goes back where it was. tone "bad": only for what can't come back. It keeps its keys and clicks to itself. */
const askFirst = ({ title, line, action, tone, go }) => {
  const from = document.activeElement,
    d = document.createElement("div"),
    of = from?.dataset?.v ? `[data-v="${from.dataset.v}"][role="radio"]` : "";
  d.className = "asking";
  d.innerHTML = `<div class="veil"></div><div class="askbox" role="alertdialog" aria-modal="true" aria-labelledby="askt" aria-describedby="askl" tabindex="-1"><h2 id="askt">${esc(title)}</h2><p id="askl">${esc(line)}</p><footer>${bt("data-no", "Cancel", { k: "quiet" })}${bt("data-yes", esc(action), tone ? { tone } : { k: "main" })}</footer></div>`;
  const yes = d.querySelector("[data-yes]"),
    no = d.querySelector("[data-no]"),
    end = (ok) => {
      if (!d.dataset.on) return;
      delete d.dataset.on;
      setTimeout(() => d.remove(), 200);
      if (ok) go();
      (from?.isConnected ? from : of && $(of))?.focus({ preventScroll: true });
    };
  d.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-yes]")) end(true);
    else if (e.target.closest("[data-no]") || e.target.matches(".veil")) end(false);
  });
  d.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") end(false);
    else if (e.key === "Enter" && e.target !== no) end(true);
    else if (e.key === "Tab") (document.activeElement === yes ? no : yes).focus();
    else return;
    e.preventDefault();
  });
  /* A press on the veil would take focus out of the question. */
  d.addEventListener("mousedown", (e) => e.target.matches(".veil") && e.preventDefault());
  $("#win").append(d);
  d.offsetWidth;
  d.dataset.on = "yes";
  yes.focus({ preventScroll: true });
};
/* The quiet pill at the foot of a pane: what is going on there, and what can be done. */
const pill = (h, c = "") => `<div class="review pop ${c}">${h}</div>`;
/* Who made or changed something, as a small face. */
const byFace = (by, z = 18, verb = "Changed by") =>
  `<span class="who" title="${verb} ${esc(by.name)}">${face({ ...by, what: "" }, z)}</span>`;
/* Meters: what is left, as a bar or a ring. Amber when it runs low, red when it is about out. at: where an even pace would be. */
const low = (p) => (p <= 10 ? 'data-low="stop"' : p <= 25 ? 'data-low="soon"' : ""),
  RING = 2 * Math.PI * 12.5;
const meter = (p, o = {}) =>
  `<span class="track" style="--p:${p}%${o.at === undefined ? "" : `;--at:${o.at}%`}" ${low(p)} ${o.title ? `title="${esc(o.title)}"` : ""}>${o.at === undefined ? "" : "<i></i>"}</span>`;
/* z: its size across (28 by default); the stroke and what is inside scale with it. */
const ring = (p, inner = "", z = 28) =>
  `<span class="ring" ${low(p)} ${z === 28 ? "" : `style="--ring-z:${z}px"`}><svg viewBox="0 0 28 28" width="${z}" height="${z}" aria-hidden="true"><circle cx="14" cy="14" r="12.5"/><circle cx="14" cy="14" r="12.5" stroke-dasharray="${RING.toFixed(2)}" stroke-dashoffset="${(RING * (1 - p / 100)).toFixed(2)}" ${p ? 'stroke-linecap="round"' : ""}/></svg>${inner}</span>`;
/* Where you are: the steps back, a slash between, then where you are. steps: [name, a], a being what the step does (data-act=…); the last has
   none, and neither does a step with nowhere to go.
   o.a: the whole way is one button (a file's folder and name, opening a menu of its siblings), ending in a chevron. o.c: a class. */
const crumbs = (steps, o = {}) => {
  const sep = '<i aria-hidden="true">/</i>',
    last = steps.length - 1;
  return o.a
    ? `<button type="button" class="crumbs ${o.c ?? ""}" data-one ${o.a}>${steps.map(([n], i) => (i === last ? `<b>${esc(n)}</b>` : `<span>${esc(n)}</span>${sep}`)).join("")}${ic("chevron-down", 12)}</button>`
    : `<nav class="crumbs ${o.c ?? ""}" aria-label="Where you are">${steps.map(([n, a], i) => (i === last ? `<b aria-current="page">${esc(n)}</b>` : `${a ? `<button type="button" ${a}>${esc(n)}</button>` : `<span>${esc(n)}</span>`}${sep}`)).join("")}</nav>`;
};
/* What a program printed, as it printed it: in a box, or bare where the place is already one (the terminal). */
const code = (t, o = {}) => `<pre class="code" ${o.bare ? "data-bare" : ""}>${esc(t)}</pre>`;
/* End of containers (B4b). */
const none = (icon, h, line, act) =>
  `<div class="none"><span class="box" style="--z:44px">${icon}</span><b>${h}</b>${line ? `<p>${line}</p>` : ""}${act}</div>`;

/* Places (routines, services, library). */
/* A place's page, the same frame in every view: the way back (o.back, what it leads to; the top level has none, so its title
   takes that line), then the title's row: mark (o.lead), title, actions (o.right). It is as wide as the panel; o.form keeps header and body to one form's width. */
const pageIn = (head, body, o = {}) =>
  `<div class="scroll page"><div class="pgin placed" ${o.form ? "data-form" : ""}>${o.back ? `<div class="wayback"><button type="button" data-act="backOut">${ic("arrow-left", 14)}<span>${esc(o.back)}</span></button></div>` : ""}<header>${o.lead ? `<span class="lead">${o.lead}</span>` : ""}<div>${head}</div>${o.right ? `<span class="right">${o.right}</span>` : ""}</header><div class="placebody">${body}</div></div></div>`;
/* End of places. */

/* R1f: a dialog's page whose head and foot stay put; only the middle scrolls, fading where it is cut. The head is pageOf's.
   o: lead, right, raw (h is drawn already), foot. */
const pageFixed = (h, body, o = {}) =>
  `<div class="page dpage"><div class="pgin phead"><header>${o.lead ? `<span class="lead">${o.lead}</span>` : ""}<div><h1>${o.raw ? h : esc(h)}</h1></div>${o.right ? `<span class="right">${o.right}</span>` : ""}</header></div><div class="scroll" data-fade><div class="pgin">${body}</div></div>${o.foot ? `<div class="pfoot">${o.foot}</div>` : ""}</div>`;

/* Search (R2d): a menu item with a second line, the words a search found in it (row data, drawn with its marks).
   Lead, name, a short fact after the name (o.s), the line under them, one trailing column (o.end). */
const miTwo = (a, h, n, line, o = {}) =>
  `<button type="button" class="item ${o.c ?? ""}" data-two ${a} role="menuitem">${h ? `<span class="lead">${optIcon(h, o.z ?? 15)}</span>` : ""}<span class="two"><span class="one"><b>${esc(n)}</b>${o.s ? `<small>${esc(o.s)}</small>` : ""}</span><span class="said">${line}</span></span>${o.end ? `<span class="ok">${o.end}</span>` : ""}</button>`;
/* End of search. */

/* Sidebar r2: where toasts show. As the app's Toaster: inside the main panel's top right corner, under its tab strip, so they
   never cover the composer nor the strip's controls. Placed each time #toast shows (toast() or toastAct()), as the panels move. */
const toastPlace = () => {
  const e = $("#toast"),
    w = $("#win").getBoundingClientRect(),
    m = $("#main").getBoundingClientRect(),
    s = $("#strip")?.getBoundingClientRect(),
    top = s?.height ? s.bottom : m.top,
    right = Math.min(s?.width ? s.right : m.right, w.right);
  e.style.setProperty("--toast-top", `${Math.round(top - w.top + 8)}px`);
  e.style.setProperty("--toast-right", `${Math.round(w.right - right + 12)}px`);
};
new MutationObserver(() => $("#toast").dataset.on === "yes" && toastPlace()).observe($("#toast"), { attributes: true, attributeFilter: ["data-on"] });
addEventListener("resize", () => $("#toast").dataset.on === "yes" && toastPlace());
/* Sidebar r2: a toast you can act on, the same dark pill as toast(), with a button (label, fn), living longer (o.ms, 5 s).
   They stack downward, the newest on top, three at most; each keeps its own time, and hovering one keeps it.
   o.lead: markup in front (a face, a logo). o.title: a strong first line, text under it. o.tone: "ask" or "info" (blue), "stop" or "bad" (red), its light beside the title.
   o.open: a click on the body runs it. Returns a function that takes it away. toast() still replaces them all. */
const toastAct = (text, label, fn, o = {}) => {
  const e = $("#toast");
  clearTimeout(tt);
  if (!e.querySelector(":scope > .tact")) e.textContent = "";
  const tone = { info: "ask", bad: "stop" }[o.tone] ?? o.tone,
    box = document.createElement("div");
  box.className = "tact pop";
  box.setAttribute("data-ink", "");
  box.toggleAttribute("data-two", !!o.title);
  box.toggleAttribute("data-go", !!o.open);
  box.innerHTML = `${o.lead ? `<span class="lead">${o.lead}</span>` : ""}<span class="tx">${o.title ? `<b><span>${esc(o.title)}</span>${tone ? sign(tone) : ""}</b>` : ""}<span>${esc(text)}</span>${!o.title && tone ? sign(tone) : ""}</span>${label ? `<button type="button" class="tbt">${esc(label)}</button>` : ""}`;
  let t;
  const hide = () => {
      clearTimeout(t);
      if (!box.isConnected || box.hasAttribute("data-out")) return;
      if (e.querySelectorAll(":scope > .tact:not([data-out])").length === 1) e.dataset.on = "no";
      box.setAttribute("data-out", "");
      setTimeout(() => box.remove(), 180);
    },
    arm = () => {
      clearTimeout(t);
      t = setTimeout(hide, o.ms ?? 5000);
    };
  box.addEventListener("mouseenter", () => clearTimeout(t));
  box.addEventListener("mouseleave", arm);
  box.addEventListener("click", (v) => {
    if (e.dataset.on !== "yes" || box.hasAttribute("data-out")) return;
    if (v.target.closest(".tbt")) fn?.();
    else if (o.open) o.open();
    else return;
    hide();
  });
  e.prepend(box);
  [...e.querySelectorAll(":scope > .tact:not([data-out])")].slice(3).forEach((x) => x.remove());
  e.dataset.on = "yes";
  arm();
  return hide;
};
/* End of sidebar r2. */
