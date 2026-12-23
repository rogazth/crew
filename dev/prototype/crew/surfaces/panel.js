// PROTOTYPE, throwaway. The right panel: the work, next to the talk. A file says who changed it and lets it be put back.
function begin() {
  // a new tab: what this chat made, then where else to go
  const x = inLib() ? null : who(),
    made = x ? [...new Set(msgs(x).flatMap((m) => m.files ?? []))] : [],
    q = (U.goto ?? "").trim(),
    hit = (s) => s.toLowerCase().includes(q.toLowerCase());
  const r = (a, i, n, s, by) => ln(n, s, by ?? "", { go: a, lead: i }),
    card = (h, l) => sec(h, l, { side: true });
  const fs = Object.keys(FILES).filter((n) => !q || hit(n)),
    url = /^\S+\.\S{2,}$/.test(q) || /^https?:/.test(q),
    f1 = (n) => r(`data-file="${esc(n)}"`, doc16(n, 18), bare(n), FILES[n].folder || "This workspace");
  const list = q
    ? card("", [
        ...fs.map(f1),
        r("data-go", url ? thing("web", 18) : ic("search", 17), url ? `Open ${q}` : `Search the web for “${q}”`),
      ])
    : card("Open", [
        r('data-tool="page"', thing("web", 18), "Browser"),
        r('data-tool="files"', folder16(18), "Files"),
        r('data-tool="terminal"', thing("shell", 18), "Terminal"),
      ]) +
      card(
        "From this chat",
        made.map((n) => {
          const c = changed(FILES[n]),
            by = fileBy(FILES[n]);
          return r(`data-file="${esc(n)}"`, doc16(n, 18), bare(n), "", c && by ? byFace(by, 20) : "");
        }),
      );
  return `<div class="begin scroll">${findBox("data-goto", "Find a file or enter a site", U.goto ?? "")}<div class="res">${list}</div></div>`;
}
const crumb = (n, right = "") => {
  const f = FILES[n];
  return `<header class="bar">${crumbs(f.folder ? [[f.folder], [bare(n)]] : [[bare(n)]], { a: `data-pop="siblings" data-of="${esc(n)}" aria-haspopup="menu" aria-expanded="${U.pop === "siblings"}"` })}<span class="gap"></span>${right}${btn("wide", U.wide ? "minimize-2" : "maximize-2", U.wide ? "Smaller" : "Larger", "", 15)}<button class="sq" data-pop="file" data-of="${esc(n)}" aria-haspopup="menu" aria-label="More" title="More" aria-expanded="${U.pop === "file"}">${ic("ellipsis")}</button></header>`;
};
const TAG = { h1: "h1", h2: "h2", p: "p", todo: "p" };
function block(b, f, old) {
  const t = old && b.was ? b.was : b.x,
    ch = !old && b.was !== undefined,
    by = fileBy(f);
  if (old && b.was === null) return "";
  const live = U.touch?.id === b.id;
  return `<${TAG[b.t]} data-b="${b.id}" ${b.t === "todo" ? `data-todo="${b.done ? "yes" : "no"}"` : ""} ${ch || live ? `data-ch="${live ? "now" : b.id === U.step ? "here" : "yes"}" style="--by:url(&quot;${by ? FACES[by.face][live ? 1 : 0] : ""}&quot;)"` : ""}>${esc(t) || "<br>"}</${TAG[b.t]}>`;
}
function paper(n) {
  const f = FILES[n],
    old = U.before === n,
    c = changed(f);
  return `${crumb(n)}<div class="scroll sheetpage" data-of="${esc(n)}"><article class="doc" ${old ? "" : 'contenteditable="true" spellcheck="false"'} role="textbox" aria-multiline="true" aria-label="${esc(bare(n))}">${f.blocks.map((b) => block(b, f, old)).join("")}</article></div>${review(n, c, old)}`;
}
function review(n, c, old) {
  // one quiet pill: go through what changed, keep it or put it back
  if (old) return pill(`<span>Before this chat</span>${press("now", "Back to now", "", "", { k: "quiet", sm: true })}`);
  if (!c) return "";
  const by = fileBy(FILES[n]);
  if (U.touch?.file === n)
    return pill(`${by ? face({ ...by, what: "work" }, 20) : ""}<span>${esc(by?.name ?? "")} is writing</span>`);
  return pill(
    `${by ? face({ ...by, what: "" }, 20) : ""}${press("next", c === 1 ? "1 change" : `${c} changes`, "", 'title="Go to the next change"', { k: "quiet", sm: true, c: "sum" })}<i></i>${press("undoAll", "Undo", "", "", { k: "quiet", sm: true })}${press("keep", "Keep", "", "", { k: "main", sm: true })}`,
  );
}
/* The cells chosen: from the open one to the other end, when shift took more. */
function span() {
  const [ay, ax] = (U.cell ?? "0,0").split(",").map(Number),
    [by, bx] = (U.cell2 ?? U.cell ?? "0,0").split(",").map(Number);
  return { y0: Math.min(ay, by), y1: Math.max(ay, by), x0: Math.min(ax, bx), x1: Math.max(ax, bx), many: !!U.cell2 && U.cell2 !== U.cell };
}
function grid(n) {
  // the sheet people know: letters, numbers, and the open cell named above it
  const f = FILES[n],
    w = f.cols.length,
    last = w - 1,
    sum = f.rows.reduce((a, r) => a + (+r[last] || 0), 0),
    old = U.before === n,
    [cy, cx] = (U.cell ?? "0,0").split(",").map(Number),
    r0 = span(),
    inR = (y, x) => r0.many && y >= r0.y0 && y <= r0.y1 && x >= r0.x0 && x <= r0.x1,
    L = (x) => String.fromCharCode(65 + x),
    show = (v, x) => `${x === last && v !== "" ? "$" : ""}${esc(money(v))}`,
    of = (r, y, x) => {
      const o = f.was[`${y},${x}`];
      return old && o !== undefined ? o : r[x];
    },
    end = f.rows.length + 2,
    wide = f.cols.map((_, x) => `<col style="width:${x ? 24 : 46}%">`).join("");
  let ref = `${L(cx)}${cy + 2}`,
    val = show(f.rows[cy]?.[cx] ?? "", cx);
  if (r0.many) {
    ref = `${L(r0.x0)}${r0.y0 + 2}:${L(r0.x1)}${r0.y1 + 2}`;
    const nums = f.rows.slice(r0.y0, r0.y1 + 1).flatMap((r) => r.slice(r0.x0, r0.x1 + 1)).filter((v) => typeof v === "number");
    val = nums.length ? `Sum ${r0.x1 === last && r0.x0 === last ? "$" : ""}${esc(money(nums.reduce((a, b) => a + b, 0)))}` : "";
  }
  return `${crumb(n)}<div class="fx"><b>${ref}</b><i></i><span>${val}</span></div><div class="scroll gridpage"><table><colgroup><col style="width:38px">${wide}</colgroup><thead><tr><th></th>${f.cols.map((_, x) => `<th data-col="${x}" ${x >= r0.x0 && x <= r0.x1 ? "data-at" : ""}>${L(x)}</th>`).join("")}</tr></thead><tbody><tr class="names"><th>1</th>${f.cols.map((c, x) => `<td ${x ? "data-n" : ""}>${c}</td>`).join("")}</tr>${f.rows
    .map(
      (r, y) =>
        `<tr><th data-row="${y}" ${y >= r0.y0 && y <= r0.y1 ? "data-at" : ""}>${y + 2}</th>${r
          .map((_, x) => {
            const k = `${y},${x}`,
              o = f.was[k];
            return `<td tabindex="0" data-c="${k}" ${x ? "data-n" : ""} ${cy === y && cx === x ? "data-sel" : ""} ${inR(y, x) ? "data-r" : ""} ${o !== undefined && !old ? `data-ch title="Was ${x === last ? "$" : ""}${money(o)}"` : ""}>${show(of(r, y, x), x)}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("")}<tr class="sum"><th>${end}</th><td>Total</td>${f.cols
    .slice(2)
    .map(() => "<td></td>")
    .join(
      "",
    )}<td data-n>$${money(sum)}</td></tr>${Array.from({ length: 14 }, (_, i) => `<tr><th>${end + 1 + i}</th>${f.cols.map(() => "<td></td>").join("")}</tr>`).join("")}</tbody></table></div>${review(n, Object.keys(f.was).length, old)}`;
}
/* Shift with a click or the arrows takes more cells; a letter or a number takes its column or its row; Cmd+C copies them. */
const sheetIn = () => FILES[ofFile()]?.cols && FILES[ofFile()];
/* A shift-click takes cells, not text. */
document.addEventListener("mousedown", (e) => {
  if (e.shiftKey && e.target.closest?.("#body .gridpage td, #body .gridpage th")) e.preventDefault();
});
document.addEventListener(
  "click",
  (e) => {
    const h = e.target.closest?.("#body .gridpage th[data-col], #body .gridpage th[data-row]"),
      c = e.target.closest?.("#body [data-c]"),
      f = sheetIn();
    if (!f || (!h && !c)) return;
    if (h) {
      const y = h.dataset.row,
        x = h.dataset.col;
      U.cell = y !== undefined ? `${y},0` : `0,${x}`;
      U.cell2 = y !== undefined ? `${y},${f.cols.length - 1}` : `${f.rows.length - 1},${x}`;
    } else if (e.shiftKey && U.cell) {
      U.cell2 = c.dataset.c;
      e.stopPropagation();
    } else {
      U.cell2 = null;
      return;
    }
    shut();
    draw();
    $(`#body [data-c="${U.cell}"]`)?.focus();
  },
  true,
);
document.addEventListener(
  "keydown",
  (e) => {
    const c = e.target.closest?.("#body [data-c]");
    if (!c || c.isContentEditable) return;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === "c") {
      const f = sheetIn(),
        r = span();
      if (!f) return;
      e.preventDefault();
      copied(
        f.rows
          .slice(r.y0, r.y1 + 1)
          .map((row) => row.slice(r.x0, r.x1 + 1).join("\t"))
          .join("\n"),
        r.many ? "Cells" : "Cell",
      );
      return;
    }
    if (k === "escape" && U.cell2) {
      U.cell2 = null;
      e.stopPropagation();
      return draw();
    }
    if (!/^arrow/.test(k)) return;
    if (!e.shiftKey) {
      U.cell2 = null;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const f = sheetIn();
    let [y, x] = (U.cell2 ?? U.cell).split(",").map(Number);
    y = Math.max(0, Math.min(f.rows.length - 1, y + (k === "arrowdown") - (k === "arrowup")));
    x = Math.max(0, Math.min(f.cols.length - 1, x + (k === "arrowright") - (k === "arrowleft")));
    U.cell2 = `${y},${x}`;
    draw();
    $(`#body [data-c="${U.cell}"]`)?.focus();
  },
  true,
);
function picture(n) {
  const z = U.zoom ?? 1;
  return `${crumb(n)}<div class="scroll picpage"><div class="pic" style="--zoom:${z}">${FILES[n].image}</div></div>${pill(`${btn("zoomOut", "minus", "Smaller", z <= 0.5 ? "disabled" : "", 15)}${press("zoomFit", `${Math.round(z * 100)}%`, "", 'title="Fit"', { k: "quiet", sm: true, c: "sum" })}${btn("zoomIn", "plus", "Larger", z >= 3 ? "disabled" : "", 15)}`, "zoom")}`;
}
/* The browser: a few made-up sites to move between, a history for each tab, and the time a page takes to come. */
const host = (u) => (u ?? "").split(/[/?#]/)[0],
  query = (u) => decodeURIComponent((u.split("q=")[1] ?? "").replace(/\+/g, " "));
const SITES = {
  "flights.example.com": "Flights to Lisbon",
  "guide.example.com/lisbon": "Three days in Lisbon",
  "weather.example.com/lisbon": "Lisbon weather",
  "localhost:5173": "Lisbon trip",
  history: "History",
};
const pageName = (u) => (host(u) === "search.example.com" ? query(u) || "Search" : (SITES[u] ?? host(u)) || "New page");
const RESULTS = [
  ["flights.example.com", "Porto to Lisbon flights", "Thursday, May 14. Direct and one stop, from $330."],
  ["guide.example.com/lisbon", "Three days in Lisbon", "Alfama, Belém and the tram up to the castle."],
  ["weather.example.com/lisbon", "Lisbon weather", "Sunny most of the week, 24° in the afternoon."],
  ["tram28.example.com", "Tram 28 timetable", "Every 12 minutes from Martim Moniz."],
];
const webLink = (u, h) => `<button type="button" class="a" data-act="nav" data-u="${esc(u)}">${h}</button>`;
function siteBody(t) {
  const u = t.u,
    x = who(),
    drive = !U.mine && x && u === "flights.example.com",
    c = x?.msgs?.find((m) => m.pick),
    done = c?.done;
  if (u === "flights.example.com")
    return `<div class="site"><nav><b>Skyward</b><span>Flights</span><span>Stays</span><span>Help</span></nav><section><h1>Porto to Lisbon</h1><p>Thursday, May 14. One traveller.</p><div class="pills"><i data-on>Before noon</i><i>Direct</i><i>Any price</i></div>${webBtn("alerts", t.alerts ? "Price alerts on" : "Get price alerts", t.alerts ? "check" : "bell")}</section>${[
      ["9:40", "6:50", "Direct", "2 h 50", 420],
      ["11:15", "6:05", "One stop", "5 h 10", 330],
      ["11:55", "7:20", "One stop", "4 h 35", 365],
    ]
      .map(
        ([a, b, s, d, p], i) =>
          `<article ${done === i || (done === undefined && i === 0 && drive) ? "data-aim" : ""}><span class="wing" style="--h:${[210, 28, 150][i]}">${ic("plane", 15)}</span><div><b>${b} to ${a}</b><small>${s}, ${d}</small></div><em>$${p}</em><span class="buy">${done === i ? "Booked" : "Select"}</span></article>`,
      )
      .join("")}</div>`;
  if (host(u) === "search.example.com") {
    const q = query(u),
      l = RESULTS.filter(([, n, s]) => q.split(/\s+/).some((w) => w.length > 2 && (n + s).toLowerCase().includes(w.toLowerCase())));
    return `<div class="serp"><header><b>Search</b><span>${esc(q)}</span></header>${(l.length ? l : RESULTS)
      .map(([v, n, s]) => `<article><small>${esc(v)}</small>${webLink(v, esc(n))}<p>${esc(s)}</p></article>`)
      .join("")}</div>`;
  }
  if (u === "guide.example.com/lisbon")
    return `<div class="story"><nav><b>Wander</b><span>Guides</span><span>Maps</span></nav><article><small>City guide</small><h1>Three days in Lisbon</h1><p>Start high and walk down. Take the tram to the castle early, before the queues, then lose yourself in the lanes of Alfama on the way back to the river.</p><h2>Day two</h2><p>Belém in the morning, for the tower and the custard tarts. In the afternoon the riverside walk brings you back to Cais do Sodré.</p><h2>Day three</h2><p>Sintra is forty minutes by train. Check the ${webLink("weather.example.com/lisbon", "weather")} first: the hills hold the fog.</p><p>Getting there: ${webLink("flights.example.com", "flights from Porto")}.</p><p>Take them with you: ${dlLink("Lisbon metro map.pdf", "the metro map")} and ${dlLink("Sintra trails.pdf", "the Sintra trails")}.</p></article></div>`;
  if (u === "weather.example.com/lisbon")
    return `<div class="story"><nav><b>Skies</b><span>Forecast</span><span>Radar</span></nav><article><small>Lisbon, Portugal</small><h1>24° and sunny</h1><div class="days">${[
      ["Thu", 24],
      ["Fri", 25],
      ["Sat", 22],
      ["Sun", 20],
      ["Mon", 23],
    ]
      .map(([d, c]) => `<span><small>${d}</small>${ic("sun", 18)}<b>${c}°</b></span>`)
      .join("")}</div><p>Light wind from the north. Fog on the hills of Sintra in the mornings.</p>${permAt(host(u), "Location") === "Allow" ? `<p class="near">${ic("map-pin", 14)}Near you in Alfama, 23° now</p>` : webBtn("locate", "Use my location", "map-pin")}</article></div>`;
  if (host(u) === "localhost:5173")
    return `<div class="story"><nav><b>lisbon-trip</b><span>Days</span><span>Budget</span></nav><article><small>localhost</small><h1>Lisbon trip</h1><p>Thursday, May 14 to Sunday, May 17. Three days, one traveller.</p><p>Edit <span class="mono">src/App.jsx</span> and save to reload.</p></article></div>`;
  return "";
}
/* A page that won't come is said in the browser's own words, not as a white page. */
const unreachable = (t) =>
  none(
    ic("globe", 22),
    "This site can't be reached",
    `<span class="mono">${esc(host(t.u))}</span> took too long to answer.<br><span class="mono">ERR_CONNECTION_TIMED_OUT</span>`,
    press("reload", "Try again"),
  );
const hist = (t) => {
  t.h ??= t.u ? [t.u] : [];
  t.i ??= t.h.length - 1;
  return t;
};
function fetchPage(t) {
  const k = (t.lt = uid());
  t.loading = true;
  later(calm.matches ? 0 : 650, () => {
    if (t.lt !== k) return;
    t.loading = false;
    askFor(t);
    draw();
  });
}
function nav(t, u) {
  hist(t);
  if (u === t.u) return fetchPage(t);
  t.h = [...t.h.slice(0, t.i + 1), u];
  t.i = t.h.length - 1;
  t.u = u;
  t.n = pageName(u);
  t.asked = false;
  saw(u);
  fetchPage(t);
}
function step(by) {
  const t = hist(tools().l[tools().at]),
    i = t.i + by;
  if (t.k !== "page" || i < 0 || i >= t.h.length) return;
  t.i = i;
  t.u = t.h[i];
  t.n = pageName(t.u);
  fetchPage(t);
}
function web(t) {
  hist(t);
  const x = who(),
    held = !!x && t.u === "flights.example.com" && !t.loading && U.mine !== "stop",
    drive = held && !U.mine,
    inner = t.u === "history",
    body = inner ? "" : siteBody(t),
    gone = t.u && !inner && !body && !t.loading,
    no = drive ? "disabled" : "",
    z = t.zoom ?? 1;
  const bar = `<header class="bar addr" ${t.loading ? "data-load" : ""}>${btn("webBack", "arrow-left", "Back", t.i > 0 && !drive ? "" : "disabled", 15)}${btn("webFwd", "arrow-right", "Forward", t.i < t.h.length - 1 && !drive ? "" : "disabled", 15)}${t.loading ? btn("stopLoad", "x", "Stop", "", 15) : btn("reload", "rotate-cw", "Reload", t.u && !drive && !inner ? "" : "disabled", 14)}${findBox(`data-url ${no}`, "Enter an address or search", inner ? "History" : t.u, { lead: siteChip(t, gone) })}${moreButton(inner)}${btn("wide", U.wide ? "minimize-2" : "maximize-2", U.wide ? "Smaller" : "Larger", "", 15)}</header>`;
  if (inner) return bar + webHistory();
  const page = gone
    ? `<div class="scroll gone">${unreachable(t)}</div>`
    : `<div class="scroll webpage" ${drive ? 'data-drive aria-disabled="true"' : ""} ${t.loading ? "data-load" : ""}>${t.loading ? "" : body ? `<div class="wz" style="zoom:${z}">${body}</div>` : `<div class="blank"><span class="glob">${ic("globe", 22)}</span></div>`}${drive ? `<span class="hand">${'<svg width="18" height="20" viewBox="0 0 18 20"><path d="M2 1.6 15.4 9.4 9.2 11 6.2 17z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'}${mark(x, 22)}</span>` : ""}</div>`;
  const nm = x?.kind === "bot" ? esc(x.name) : "Agent",
    q = { k: "quiet", sm: true },
    hold = held
      ? pill(
          drive
            ? `${mark(x, 20)}<span>${nm} is using this page</span>${press("mine", "Take control", "", "", q)}<i></i>${press("letGo", "Stop", "", 'title="Stop using this page"', q)}`
            : `<span>You have control</span>${press("yours", "Hand back", "", "", q)}`,
        )
      : "";
  return bar + page + wantsOf(t) + hold;
}
/* R2c: the browser's own parts. What a site may use, asked by the page and kept for each site with the sites in Settings,
   what was downloaded, and where you have been. */
const PERM4 = ["Camera", "Microphone", "Location", "Notifications"],
  WANTS = { Camera: "Use your camera", Microphone: "Use your microphone", Location: "Know your location", Notifications: "Show notifications" };
const siteOf = (h, make) => {
  const l = PX().sites;
  let s = l.find((x) => x.n === h);
  if (!s && make) l.push((s = { n: h, p: {} }));
  return s;
};
const permAt = (h, p) => siteOf(h)?.p[p] ?? "Ask",
  permSet = (h, p, v) => (siteOf(h, true).p[p] = v);
for (const p of PERM4) {
  OPTS["web.p." + p] = () => [
    ["Allow", "Allow"],
    ["Ask", "Ask"],
    ["Block", "Block"],
  ];
  back["web.p." + p] = [() => permAt(U.of, p), (v) => permSet(U.of, p, v)];
}
/* The lock (or the laptop, for a page on this Mac) opens what the site is and what it may use. */
function siteChip(t, gone) {
  if (t.u === "history") return `<span class="schip">${ic("history", 13)}</span>`;
  if (!t.u || gone || t.loading) return `<span class="schip">${ic("globe", 12)}</span>`;
  const h = host(t.u);
  return `<button type="button" class="schip" data-pop="site" data-of="${esc(h)}" aria-haspopup="dialog" aria-expanded="${U.pop === "site"}" aria-label="About ${esc(h)}" title="About this site">${ic(/^localhost/.test(h) ? "laptop" : "lock", 12)}</button>`;
}
/* A button on one of the made-up pages. */
const webBtn = (act, label, i) => `<button type="button" class="wbtn" data-act="${act}">${ic(i, 14)}${label}</button>`;
/* What a page asks for comes over the page, under the address, and waits there until you answer. */
function askFor(t) {
  const h = host(t.u);
  if (t.u === "weather.example.com/lisbon" && !t.asked && permAt(h, "Location") === "Ask") {
    t.asked = true;
    U.wants = { t: t.key, h, p: "Location" };
  }
}
function wantsOf(t) {
  const w = U.wants;
  if (!w || w.t !== t.key || t.loading || host(t.u) !== w.h) return "";
  return `<div class="wants pop" role="dialog" aria-label="${esc(w.h)} wants to ${esc(WANTS[w.p].toLowerCase())}"><header><span class="box">${ic(SITE[w.p], 16)}</span><b>${esc(w.h)} wants to ${esc(WANTS[w.p].toLowerCase())}</b>${btn("wantsShut", "x", "Close", "", 14)}</header><footer>${press("wantsNo", "Block", "", "", { sm: true })}${press("wantsYes", "Allow", "", "", { k: "main", sm: true })}</footer></div>`;
}
/* Downloads: a ring takes the ⋯'s place while one runs, so nothing in the bar moves; the list opens from the ⋯ menu. */
const dlLink = (n, h) => `<button type="button" class="a" data-act="dlGet" data-n="${esc(n)}">${h}</button>`;
const ringOf = (p) =>
  `<svg class="dring" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7.5"/><circle cx="9" cy="9" r="7.5" stroke-dasharray="47.12" stroke-dashoffset="${(47.12 * (1 - p / 100)).toFixed(2)}"/></svg>`;
const dlNow = () => {
  const r = (U.dls ?? []).filter((d) => d.st === "run");
  return r.length ? Math.round(r.reduce((a, d) => a + d.p, 0) / r.length) : -1;
};
function moreButton(off) {
  const p = dlNow();
  return `<button type="button" class="sq wmore" data-pop="webMore" aria-haspopup="menu" aria-label="${p < 0 ? "More" : `More, downloading ${p}%`}" title="More" aria-expanded="${U.pop === "webMore"}" ${off ? "disabled" : ""}>${p < 0 ? ic("ellipsis") : ringOf(p)}</button>`;
}
function dlRow(d) {
  const run = d.st === "run",
    bad = d.st === "fail",
    act = run ? btn("dlStop", "x", "Cancel", `data-id="${d.id}"`, 14) : bad ? btn("dlAgain", "rotate-cw", "Try again", `data-id="${d.id}"`, 14) : FILES[d.n] ? btn("dlShow", "folder-open", "Show in Files", `data-id="${d.id}"`, 14) : "";
  return `<div class="dl" data-st="${d.st}">${d.st === "done" && FILES[d.n] ? `<button type="button" class="hit" data-act="dlOpen" data-id="${d.id}" aria-label="Open ${esc(d.n)}"></button>` : ""}<span class="lead">${doc16(d.n)}</span><span class="dn"><b>${esc(d.n)}</b>${run ? `<span class="dbar"><i style="width:${d.p}%"></i></span>` : ""}</span><small ${bad ? "data-bad" : ""}>${run ? `${d.p}%` : bad ? "Failed" : d.st === "stop" ? "Canceled" : d.size}</small>${act}</div>`;
}
const DLS = {
  "Lisbon metro map.pdf": ["1.2 MB", [["h1", "Lisbon metro map"], ["p", "Four lines: blue, yellow, green and red. Baixa-Chiado joins blue and green."], ["p", "Trains every 5 to 8 minutes, from 6:30 in the morning to 1:00 at night."]]],
  "Sintra trails.pdf": ["3.4 MB", [["h1", "Sintra trails"], ["p", "From the station up to the Moorish Castle: 50 minutes, steep after the church."], ["p", "Pena Park to the Cruz Alta, the highest point of the hills: 30 minutes."]]],
};
function dlStart(n, d) {
  const l = (U.dls ??= []);
  d ??= { id: uid(), n, size: DLS[n]?.[0] ?? "", tries: 0 };
  Object.assign(d, { p: 0, st: "run", tries: d.tries + 1 });
  if (!l.includes(d)) l.unshift(d);
  const k = (d.k = uid()),
    fail = n === "Sintra trails.pdf" && d.tries === 1;
  const tick = () => {
    if (d.k !== k || d.st !== "run") return;
    d.p = Math.min(100, d.p + 14);
    if (fail && d.p >= 42) d.st = "fail";
    else if (d.p >= 100) {
      d.st = "done";
      let name = n,
        i = 1;
      while (FILES[name]) name = n.replace(/(\.[^.]+)$/, ` (${i++})$1`);
      d.n = name;
      FILES[name] = { folder: "Downloads", by: null, blocks: (DLS[n]?.[1] ?? [["h1", bare(n)]]).map(([t, x], j) => ({ id: `dl${d.id}-${j}`, t, x })) };
    } else later(160, tick);
    draw();
  };
  calm.matches ? ((d.p = 86), tick()) : later(160, tick);
}
/* Where this browser has been: today first. */
const hhmm = () => new Date().toTimeString().slice(0, 5);
const WH = () =>
  (U.whist ??=
    S.state === "new"
      ? []
      : [
          { u: "flights.example.com", n: "Flights to Lisbon", day: "Today", at: "9:41" },
          { u: "search.example.com/?q=lisbon%20tram", n: "lisbon tram", day: "Today", at: "9:28" },
          { u: "guide.example.com/lisbon", n: "Three days in Lisbon", day: "Today", at: "9:22" },
          { u: "weather.example.com/lisbon", n: "Lisbon weather", day: "Yesterday", at: "18:02" },
          ...(S.state === "stress"
            ? [
                { u: "a-very-long-subdomain-for-testing.staging.internal-tools.example.com/reports/2026/q4/the-final-one", n: "Quarterly report with a title that goes on far past where the line ends", day: "Yesterday", at: "17:58" },
                { u: "日本語のサイト.example.jp", n: "リスボンの週末旅行ガイド 🚋", day: "Yesterday", at: "17:40" },
                ...Array.from({ length: 14 }, (_, i) => ({ u: `news.example.com/${i + 1}`, n: `Lisbon news, page ${i + 1}`, day: "Monday", at: `${10 + (i >> 1)}:${String((i * 7) % 60).padStart(2, "0")}` })),
              ]
            : []),
        ]);
function saw(u) {
  if (!u || u === "history") return;
  const l = WH(),
    i = l.findIndex((e) => e.u === u && e.day === "Today");
  if (i >= 0) l.splice(i, 1);
  l.unshift({ u, n: pageName(u), day: "Today", at: hhmm() });
}
function webHistory() {
  const all = WH(),
    q = (U.hq ?? "").trim().toLowerCase(),
    l = all.map((e, i) => [e, i]).filter(([e]) => !q || (e.n + " " + e.u).toLowerCase().includes(q)),
    days = [...new Set(l.map(([e]) => e.day))];
  const body = !all.length
    ? none(ic("history", 22), "No history yet", "", "")
    : !l.length
      ? none(ic("search", 22), "No results", "", "")
      : days
          .map((d) =>
            sec(
              d,
              l
                .filter(([e]) => e.day === d)
                .map(([e, i]) => ln(e.n, "", `<small class="wu" title="${esc(host(e.u))}" data-act="nav" data-u="${esc(e.u)}">${esc(host(e.u))}</small><small>${e.at}</small>${btn("histDrop", "x", "Remove", `data-i="${i}"`, 14)}`, { go: `data-act="nav" data-u="${esc(e.u)}"`, lead: thing("web", 16) })),
              { side: true },
            ),
          )
          .join("");
  return `<div class="scroll whist"><div class="whtop">${findBox('data-box="web.hq"', "Search history", U.hq ?? "")}${press("histClear", U.hsure ? "Clear all" : "Clear", "", all.length ? "" : "disabled", { sm: true, tone: U.hsure ? "bad" : "" })}</div>${body}</div>`;
}
back["web.hq"] = [() => U.hq ?? "", (v) => ((U.hq = v), (U.hsure = false))];
/* R2c: the Files tab. All the files by folder, or only what agents changed; and the text in them, searched. */
OPTS["files.view"] = () => [
  ["all", "Files"],
  ["changes", "Changes"],
];
back["files.view"] = [() => U.fview ?? "all", (v) => (U.fview = v)];
back["files.q"] = [() => U.fq ?? "", (v) => (U.fq = v)];
function tree() {
  const v = U.fview ?? "all",
    g = {};
  for (const n in FILES) (g[FILES[n].folder] ??= []).push(n);
  U.shutf ??= { Taxes: 1 };
  const dirs = Object.keys(g).filter(Boolean),
    open = dirs.some((k) => !U.shutf[k]),
    look = v === "all" && U.fsearch;
  const head = `<header class="bar xhead">${seg("files.view")}<span class="gap"></span>${v === "all" ? btn("fsearch", "search", "Search in files", `aria-pressed="${!!U.fsearch}"`, 15) + btn("fcollapse", "chevrons-up-down", "Collapse folders", open && !look ? "" : "disabled", 15) : ""}${btn("wide", U.wide ? "minimize-2" : "maximize-2", U.wide ? "Smaller" : "Larger", "", 15)}</header>`;
  if (v === "changes") return head + xChanges();
  const find = look
    ? `<div class="xfind">${findBox('data-box="files.q"', "Search text in files", U.fq ?? "")}<button type="button" class="sq xflag" data-act="fcase" aria-pressed="${!!U.fcase}" aria-label="Match case" title="Match case">Aa</button><button type="button" class="sq xflag" data-act="fword" aria-pressed="${!!U.fword}" aria-label="Match whole word" title="Match whole word"><u>ab</u></button></div>`
    : "";
  if (look && (U.fq ?? "").trim()) return head + find + xFinds(U.fq.trim());
  const f = (n) => {
    const by = changed(FILES[n]) && fileBy(FILES[n]);
    return rowOf(`data-file="${esc(n)}"`, doc16(n), bare(n), { on: U.reveal === n, ...(by ? { end: byFace(by, 18) } : {}) });
  };
  const list = Object.keys(FILES).length
    ? `${dirs
        .map(
          (k) =>
            `<div class="dir" ${U.shutf[k] ? "" : "data-open"}>${rowOf(`data-dir="${esc(k)}" aria-expanded="${!U.shutf[k]}"`, folder16(), k, { end: `<span class="turn">${ic("chevron-right", 13)}</span>` })}<div class="fold"><div>${g[k].map(f).join("")}</div></div></div>`,
        )
        .join("")}${(g[""] ?? []).map(f).join("")}`
    : none(folder16(24), "No files yet", "", "");
  return `${head}${find}<div class="scroll tree" role="tree" aria-label="Files">${list}</div>`;
}
/* The lines of a file as search sees them: a paragraph, or a row of the sheet. */
const xLines = (n) => {
  const f = FILES[n];
  return f.blocks ? f.blocks.map((b) => [b.id, b.x]) : f.rows ? [[null, f.cols.join("  ")], ...f.rows.map((r, y) => [`${y},0`, r.join("  ")])] : [];
};
const reOf = (q) => new RegExp(`${U.fword ? "\\b" : ""}${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${U.fword ? "\\b" : ""}`, U.fcase ? "g" : "gi");
/* Where it was found, with a little of what is around it, the words found marked. */
function xSnip(t, re) {
  re.lastIndex = 0;
  const m = re.exec(t),
    a = Math.max(0, m.index - 24),
    s = t.slice(a, m.index + 120);
  let h = a ? "…" : "",
    i = 0;
  re.lastIndex = 0;
  for (const x of s.matchAll(re)) {
    h += `${esc(s.slice(i, x.index))}<mark>${esc(x[0])}</mark>`;
    i = x.index + x[0].length;
  }
  re.lastIndex = 0;
  return h + esc(s.slice(i));
}
function xFinds(q) {
  const re = reOf(q),
    got = Object.keys(FILES)
      .map((n) => [n, xLines(n).filter(([, t]) => ((re.lastIndex = 0), re.test(t)))])
      .filter(([, l]) => l.length);
  if (!got.length) return `<div class="scroll tree">${none(ic("search", 22), "No results", "", "")}</div>`;
  return `<div class="scroll tree xres">${got
    .map(
      ([n, l]) =>
        `<div class="xgroup">${rowOf(`data-file="${esc(n)}"`, doc16(n), bare(n), { end: FILES[n].folder ? `<small>${esc(FILES[n].folder)}</small>` : "" })}${l.map(([id, t]) => rowOf(`data-act="fhit" data-n="${esc(n)}" ${id ? `data-b="${id}"` : ""}`, "", xSnip(t, re), { raw: true, c: "xhit" })).join("")}</div>`,
    )
    .join("")}</div>`;
}
/* What agents changed, file by file: open one to see the difference, keep it or put it back. */
function xChanges() {
  const l = Object.keys(FILES).filter((n) => changed(FILES[n])),
    q = { k: "quiet", sm: true };
  if (!l.length) return `<div class="scroll tree">${none(ic("check", 22), "No changes", "", "")}</div>`;
  return `<div class="scroll xchg">${card(
    l.map((n) => {
      const by = fileBy(FILES[n]),
        a = `data-n="${esc(n)}"`;
      return ln(bare(n), "", `${by ? byFace(by, 18) : ""}${l.length > 1 ? press("undoOf", "Undo", "", a, q) + press("keepOf", "Keep", "", a, q) : ""}`, { go: `data-act="diffOf" ${a}`, lead: doc16(n, 18) });
    }),
  )}</div>${pill(`${press("undoEvery", "Undo all", "", "", q)}${press("keepEvery", "Keep all", "", "", { k: "main", sm: true })}`)}`;
}
/* The difference: what was taken out, then what came in, the rest quieter around it. */
function diffView(n) {
  const f = FILES[n],
    L = (x) => String.fromCharCode(65 + x),
    line = (d, h, at = "") => `<p ${d ? `data-d="${d}"` : ""}><i>${d === "-" ? "−" : d}</i>${at ? `<em>${at}</em>` : ""}<span>${h ? esc(h) : "<br>"}</span></p>`;
  const rows = f.blocks
    ? f.blocks
        .map((b) => (b.was === undefined ? line("", b.x) : (b.was === null ? "" : line("-", b.was)) + line("+", b.x)))
        .join("")
    : Object.entries(f.was ?? {})
        .map(([k, was]) => {
          const [y, x] = k.split(",").map(Number);
          return line("-", money(was), `${L(x)}${y + 1}`) + line("+", money(f.rows[y][x]), `${L(x)}${y + 1}`);
        })
        .join("");
  const c = changed(f),
    q = { k: "quiet", sm: true };
  return `${crumb(n)}<div class="scroll diff" data-of="${esc(n)}"><div class="dlist" role="list" aria-label="Changes to ${esc(n)}">${rows}</div></div>${pill(`<span>${c === 1 ? "1 change" : `${c} changes`}</span>${press("diffOff", "Back to file", "", "", q)}<i></i>${press("undoAll", "Undo", "", "", q)}${press("keep", "Keep", "", "", { k: "main", sm: true })}`)}`;
}
/* A terminal: a zsh-like session in the workspace's folder, with its scrollback, its history and a process you can stop. */
const tickAt = (i) => {
  const s = 9 * 3600 + 12 * 60 + 4 + i * 37;
  return [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":");
};
const LOGS = {
  "Price watch": ["node watch.js --from OPO --to LIS --date 2027-05-14", ["Watching 3 airlines every 10 minutes"], (i) => `${tickAt(i)}  Checked 14 flights, lowest $${[330, 330, 328, 330, 331, 329][i % 6]}`],
  "Preview site": ["npm run dev", ["> site@0.4.0 dev", "> vite", "", "  VITE v6.0.3  ready in 388 ms", "", "  ➜  Local:   http://localhost:5173/", "  ➜  Network: use --host to expose", ""], (i) => `${tickAt(i)} [vite] page reload src/${["App.tsx", "pages/Home.tsx", "styles.css"][i % 3]}`],
  "Image export": ["./export.sh --size 2x", ["Exporting 48 images to ./out"], (i) => `${tickAt(i)}  Exported ${["hero", "card", "banner", "thumb"][i % 4]}-${i + 1}.png`],
  "Photo sync": ["./sync.sh --watch", ["Watching 3 folders"], (i) => `${tickAt(i)}  ${412 + i} photos up to date`],
};
const logOf = (n) => LOGS[n] ?? [`./run.sh "${n}"`, ["Started"], (i) => `${tickAt(i)}  Still running`];
const homeOf = () => space().name,
  cwdOf = (t) => t.cwd ?? U.folder,
  ps = (dir) => `<span class="ps">me@mac ${esc(dir || homeOf())} %</span>`;
const DEV = ["", "> lisbon-trip@1.0.0 dev", "> vite", "", "  VITE v6.0.3  ready in 412 ms", "", "  ➜  Local:   http://localhost:5173/", "  ➜  Network: use --host to expose"];
/* Where a process tab's process runs: the chat it belongs to, while it runs. */
const runOf = (t) => Object.keys(U.runs).find((k) => U.runs[k].procs.includes(t.n));
function procLines(t) {
  const [cmd, head, tick] = logOf(t.n);
  t.ticks ??= 6;
  return [[cwdOf(t), cmd], ...head.map((s) => ["", s]), ...Array.from({ length: t.ticks }, (_, i) => ["", tick(i)]), ...(runsOn(t) ? [] : [["", "^C"]])];
}
function term(t) {
  const line = ([k, s]) => (k !== "" && k !== undefined ? `<div class="cmd">${ps(k)}<b>${esc(s)}</b></div>` : code(s, { bare: true }));
  if (t.out) {
    const on = runsOn(t);
    if (on) t.of = runOf(t);
    const out = procLines(t);
    return `<div class="scroll term">${out.map(line).join("")}${on ? "" : `<label class="cmd">${ps(cwdOf(t))}<input data-term aria-label="Command" spellcheck="false" autocomplete="off"></label>`}</div>`;
  }
  if (!t.seed) {
    t.seed = 1;
    t.lines.unshift(["", "Last login: Wed Dec 23 09:12:40 on ttys002"]);
  }
  return `<div class="scroll term">${t.lines.map(line).join("")}<label class="cmd">${t.run ? "" : ps(cwdOf(t))}<input data-term aria-label="${t.run ? "Input" : "Command"}" spellcheck="false" autocomplete="off"></label></div>`;
}
const inCwd = (t) => Object.keys(FILES).filter((n) => (FILES[n].folder || "") === (cwdOf(t) === homeOf() ? "" : cwdOf(t))),
  dirs = () => [...new Set(Object.values(FILES).map((f) => f.folder).filter(Boolean))],
  findFile = (t, a) => {
    const v = a.replace(/^["']|["']$/g, "").replace(/^\.\//, ""),
      [d, n] = v.includes("/") ? v.split("/") : [null, v];
    return Object.keys(FILES).find((k) => k.toLowerCase() === n.toLowerCase() && (d ? FILES[k].folder === d : inCwd(t).includes(k)));
  };
function textOf(n) {
  const f = FILES[n];
  if (f.blocks) return f.blocks.map((b) => (b.t === "h1" ? "# " : b.t === "h2" ? "## " : b.t === "todo" ? (b.done ? "- [x] " : "- [ ] ") : "") + b.x).join("\n\n");
  if (f.cols) return [f.cols, ...f.rows].map((r) => r.join(",")).join("\n");
  return f.image ?? "";
}
const SHELL = {
  ls: (t) => [...(cwdOf(t) === homeOf() ? dirs() : []), ...inCwd(t)].map((n) => (/\s/.test(n) ? `'${n}'` : n)).join("  "),
  pwd: (t) => `/Users/me/${homeOf()}${cwdOf(t) === homeOf() ? "" : "/" + cwdOf(t)}`,
  cd: (t, a) => {
    const v = a.replace(/^["']|["']$/g, "").replace(/\/$/, "");
    if (!v || v === "~" || v === ".." || v === "/") return void (t.cwd = homeOf());
    const d = dirs().find((x) => x.toLowerCase() === v.toLowerCase());
    if (d && cwdOf(t) === homeOf()) return void (t.cwd = d);
    return `cd: no such file or directory: ${v}`;
  },
  cat: (t, a) => {
    const n = a && findFile(t, a);
    return !a ? "" : !n ? `cat: ${a}: No such file or directory` : FILES[n].image ? `cat: ${n}: is a picture` : textOf(n);
  },
  open: (t, a) => {
    const n = a && findFile(t, a);
    if (!n) return `The file ${a || "."} does not exist.`;
    later(0, () => {
      open(file(n));
      draw();
    });
  },
  echo: (t, a) => a.replace(/^["']|["']$/g, ""),
  whoami: () => "me",
  date: () => new Date().toString().slice(0, 24),
  history: (t) => (t.hist ?? []).map((c, i) => `${String(i + 1).padStart(5)}  ${c}`).join("\n"),
  git: (t, a) =>
    a === "status" ? "On branch main\nYour branch is up to date with 'origin/main'.\n\nnothing to commit, working tree clean" : a === "branch" ? "* main" : `git: '${a}' is not a git command. See 'git --help'.`,
  help: () => "ls  cd  pwd  cat  open  echo  whoami  date  history  git status  npm run dev  clear",
};
function ran(t, v) {
  if (t.out && runsOn(t)) return;
  if (t.run) return void (v && t.lines.push(["", v]));
  if (v) (t.hist ??= []).push(v);
  t.hi = null;
  if (t.out) {
    /* A process that stopped leaves a shell behind it. */
    t.lines = procLines(t);
    t.out = null;
    t.seed = 1;
  }
  if (v === "clear") return void (t.lines = []);
  t.lines.push([cwdOf(t), v]);
  if (!v) return;
  const [c, ...r] = v.split(/\s+/),
    a = r.join(" ");
  if (c === "npm" && /^(run dev|start)$/.test(a)) {
    t.run = true;
    t.lines.push(...DEV.slice(0, 4).map((s) => ["", s]));
    later(calm.matches ? 0 : 450, () => {
      if (!t.run) return;
      t.lines.push(...DEV.slice(4).map((s) => ["", s]));
      draw();
      bottom();
    });
    return;
  }
  const o = SHELL[c] ? SHELL[c](t, a) : `zsh: command not found: ${c}`;
  if (o) t.lines.push(["", o]);
}
const bottom = () => {
  const e = $("#body .term");
  if (e) e.scrollTop = 1e6;
};
/* Ctrl+C stops what runs, the arrows walk back through what was typed. */
document.addEventListener("keydown", (e) => {
  const i = e.target.closest?.("[data-term]");
  if (!i) return;
  const t = tools().l[tools().at];
  if (e.ctrlKey && e.key.toLowerCase() === "c" && !getSelection().toString()) {
    e.preventDefault();
    if (t.run) {
      ACT.end_run();
      return draw();
    }
    t.lines.push([cwdOf(t), i.value + "^C"]);
    i.value = "";
    draw();
    bottom();
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase() === "l") {
    e.preventDefault();
    t.lines = [];
    return draw();
  }
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  const h = t.hist ?? [];
  if (!h.length) return;
  e.preventDefault();
  t.hi = Math.max(0, Math.min((t.hi ?? h.length) + (e.key === "ArrowUp" ? -1 : 1), h.length));
  i.value = h[t.hi] ?? "";
  i.setSelectionRange(i.value.length, i.value.length);
});
/* A click on the terminal gives it the keyboard, unless words are being chosen. */
document.addEventListener("click", (e) => {
  const t = e.target.closest?.("#body .term");
  if (t && getSelection().isCollapsed && !e.target.closest("input, button")) $("[data-term]", t)?.focus();
});
/* A running process keeps writing while you watch it. */
setInterval(() => {
  if (!U || document.hidden || $("#win")?.dataset.works !== "yes") return;
  const t = tools().l[tools().at];
  if (t?.k !== "terminal" || !t.out || !runsOn(t)) return;
  const e = $("#body .term"),
    end = e && e.scrollTop + e.clientHeight >= e.scrollHeight - 8;
  t.ticks = (t.ticks ?? 6) + 1;
  draw();
  if (end) bottom();
}, 3200);
/* What a subagent is doing, to look in on it, answer it or stop it. Its talk is drawn by the chat (chat.js chKid):
   the same messages, question card and error row as any chat. The bar keeps Stop while it is alive. */
function helper(t) {
  const x = U.runs[t.of]?.helpers.find((h) => h.name === t.n),
    w = x ? (x.w ?? "work") : t.stopped ? "gone" : "done",
    q = { k: "quiet", sm: true },
    bar =
      w === "work"
        ? pill(`<span>Working</span>${press("end_run", "Stop", "", "", q)}`)
        : w === "ask"
          ? pill(`<span>Waits for you</span>${press("end_run", "Stop", "", "", q)}`)
          : "";
  return chKid(t, x, w) + bar;
}
const runsOn = (t) => t.out && Object.values(U.runs).some((r) => r.procs.includes(t.n));
function panel() {
  const s = tools(),
    c = s.l[s.at],
    b = $("#body"),
    of = inLib() ? "library" : cur().key;
  ptabs(s, of);
  const f = c.k === "file" && FILES[c.n],
    dif = f && U.diff === c.n && changed(f),
    h =
      c.k === "tab"
        ? begin()
        : dif
          ? diffView(c.n)
          : f?.blocks
          ? paper(c.n)
          : f?.rows
            ? grid(c.n)
            : f?.image
              ? picture(c.n)
              : c.k === "page"
                ? web(c)
                : c.k === "files"
                  ? tree()
                  : c.k === "sub"
                    ? helper(c)
                    : term(c) +
                      (runsOn(c) || c.run
                        ? pill(`<span>Running</span>${press("end_run", "Stop", "", "", { k: "quiet", sm: true })}`)
                        : c.out && c.of
                          ? pill(`<span>Stopped</span>${press("rerun", "Run again", "", "", { k: "quiet", sm: true })}`)
                          : "");
  b.dataset.kind = dif ? "diff" : f?.blocks ? "doc" : f ? "file" : c.k;
  const k = of + c.key,
    was = b._k;
  if (was !== k) {
    U.step = null;
    hint(null);
    if (was) U.scroll[was] = $(".scroll", b)?.scrollTop;
  }
  if (put(b, h, k) === "fresh") {
    const e = $(".scroll", b);
    if (e) e.scrollTop = U.scroll[k] ?? (c.k === "terminal" ? 1e6 : 0);
  }
}
function lookAt(id) {
  const e = id && $(`[data-b="${id}"]`),
    p = e?.closest(".scroll");
  if (p) p.scrollTo({ top: e.offsetTop - p.clientHeight / 3, behavior: calm.matches ? "auto" : "smooth" });
}
function put_back(n, id) {
  const f = FILES[n];
  if (id && f.blocks) {
    const i = f.blocks.findIndex((b) => b.id === id),
      b = f.blocks[i];
    if (b.was === null) f.blocks.splice(i, 1);
    else {
      b.x = b.was;
      delete b.was;
    }
  } else if (f.blocks) for (const b of f.blocks.filter((b) => b.was !== undefined)) put_back(n, b.id);
  else {
    for (const k in f.was) {
      const [y, x] = k.split(",");
      f.rows[y][x] = f.was[k];
    }
    f.was = {};
  }
}
function keep(n) {
  const f = FILES[n];
  f.blocks?.forEach((b) => delete b.was);
  if (f.was) f.was = {};
}
/* Hovering a change says what was there before, with the way back beside it. */
let ht;
function hint(e) {
  clearTimeout(ht);
  const o = $("#hint");
  if (!e) {
    o.dataset.on = "no";
    o._for = null;
    return;
  }
  const n = e.closest(".sheetpage").dataset.of,
    b = FILES[n]?.blocks.find((q) => q.id === e.dataset.b);
  if (!b || b.was === undefined) return hint(null);
  ht = setTimeout(() => {
    if (!e.isConnected) return;
    put(
      o,
      `<p>${b.was === null ? "Added here" : esc(b.was)}</p>${bt(`data-undo="${b.id}" data-of="${esc(n)}"`, b.was === null ? "Remove" : "Put back", { k: "quiet", sm: true, icon: ic("undo-2", 13) })}`,
    );
    const r = e.getBoundingClientRect(),
      w = $("#win").getBoundingClientRect();
    o.style.width = Math.min(300, r.width) + "px";
    const up = r.bottom - w.top + o.offsetHeight + 70 > w.height;
    o.style.left = r.left - w.left - 4 + "px";
    o.style.top = (up ? r.top - w.top - o.offsetHeight - 8 : r.bottom - w.top + 8) + "px";
    o.dataset.on = "yes";
    o._for = e;
  }, 220);
}
/* Choosing words in a file offers to ask about them: they go to the composer as a quote. */
function askAbout() {
  const o = $("#ask"),
    s = getSelection(),
    n = s?.anchorNode,
    host = n && (n.nodeType === 3 ? n.parentElement : n)?.closest("#body .doc, #body .site, #body .term"),
    v = s?.toString().trim();
  if (!host || !v || !who()) return (o.dataset.on = "no");
  const r = s.getRangeAt(0).getBoundingClientRect(),
    w = $("#win").getBoundingClientRect(),
    x = who();
  put(o, `${mark(x, 16)}Ask ${x.kind === "bot" ? esc(x.name) : ""}`);
  hint(null);
  o._q = {
    quote: v.replace(/\s+/g, " "),
    block: (n.nodeType === 3 ? n.parentElement : n).closest("[data-b]")?.dataset.b,
    name: host.closest("[data-of]")?.dataset.of,
  };
  o.style.left =
    Math.min(Math.max(8, r.left + r.width / 2 - w.left - o.offsetWidth / 2), w.width - o.offsetWidth - 8) + "px";
  o.style.top = Math.max(8, r.top - w.top - o.offsetHeight - 8) + "px";
  o.dataset.on = "yes";
}
function wrote(d) {
  // what is typed in a file is the file
  const n = d.closest("[data-of]").dataset.of,
    f = FILES[n],
    ids = new Set();
  f.blocks = [...d.children].map((e) => {
    let id = e.dataset.b;
    const o = f.blocks.find((b) => b.id === id);
    if (!id || ids.has(id)) {
      id = "k" + uid();
      e.dataset.b = id;
      if (o) {
        e.removeAttribute("data-ch");
        if (o.t !== "todo") e.removeAttribute("data-todo");
      }
      ids.add(id);
      return { id, t: o?.t === "todo" ? "todo" : "p", x: e.innerText.trim() };
    }
    ids.add(id);
    return { ...o, x: e.innerText.replace(/\n$/, "") };
  });
  const t = tools().l[tools().at];
  delete t.look;
  $("#body")._h = paper(n);
  hint(null);
}
const ofFile = () => tools().l[tools().at].n;
/* What is typed in the address goes there, or is searched for. */
function goTo(v) {
  v = v.trim();
  if (!v) return;
  const url = /^\S+\.\S{2,}$/.test(v) || /^https?:/.test(v) || /^localhost(:\d+)?(\/|$)/.test(v),
    u = url ? v.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "") : `search.example.com/?q=${encodeURIComponent(v)}`,
    s = tools(),
    c = s.l[s.at];
  U.goto = "";
  if (c?.k === "page") return nav(c, u);
  const t = page(pageName(u), u),
    have = s.l.findIndex((x) => x.key === t.key);
  if (have >= 0) return void (s.at = have);
  s.l[s.at] = t;
  fetchPage(t);
}
/* Where a file is on this Mac. */
const pathOf = (n) => `~/${space().name}/${FILES[n]?.folder ? FILES[n].folder + "/" : ""}${n}`;
function saveCopy(n) {
  const f = FILES[n],
    csv = !!f.cols,
    a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(new Blob([textOf(n)], { type: csv ? "text/csv" : f.image ? "image/svg+xml" : "text/markdown" })),
      download: csv ? n.replace(/\.[^.]+$/, ".csv") : n,
    });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
Object.assign(RIGHT, { file: 1 });
Object.assign(POPS, {
  siblings: () => {
    const d = FILES[U.of]?.folder;
    return (
      Object.keys(FILES)
        .filter((n) => FILES[n].folder === d)
        .map((n) => mi(`data-file="${esc(n)}" data-swap`, doc16(n), bare(n), { on: n === U.of }))
        .join("") +
      "<hr>" +
      mi('data-tool="files"', "folder", "All files")
    );
  },
  file: () => {
    const f = FILES[U.of];
    return (
      (changed(f) ? mi('data-act="showDiff"', "file-text", "Show changes") + mi('data-act="before"', "history", "Before this chat") + "<hr>" : "") +
      mi('data-act="copyFile"', "copy", "Copy path") +
      mi('data-act="reveal"', "folder-open", "Show in Files") +
      (/\.pdf$/i.test(U.of) ? "" : mi('data-act="saveCopy"', "download", f.cols ? "Download as CSV" : "Download"))
    );
  },
});
Object.assign(ACT, {
  reload() {
    const t = tools().l[tools().at];
    if (t.k === "page") fetchPage(t);
  },
  stopLoad() {
    const t = tools().l[tools().at];
    t.lt = null;
    t.loading = false;
  },
  webBack() {
    step(-1);
  },
  webFwd() {
    step(1);
  },
  nav(q, b) {
    const t = tools().l[tools().at];
    if (t.k === "page") nav(t, b.dataset.u);
  },
  copyFile() {
    copied(pathOf(U.of), "Path");
  },
  reveal() {
    const n = U.of,
      d = FILES[n]?.folder;
    U.reveal = n;
    if (d) (U.shutf ??= {})[d] = 0;
    open(files());
    later(0, () => $("#body .tree [aria-current]")?.scrollIntoView({ block: "nearest" }));
  },
  saveCopy() {
    saveCopy(U.of);
  },
  rerun() {
    const t = tools().l[tools().at],
      r = U.runs[t.of];
    if (r && !r.procs.includes(t.n)) r.procs.push(t.n);
  },
  mine() {
    U.mine = true;
  },
  yours() {
    U.mine = false;
  },
  end_run() {
    const t = tools().l[tools().at];
    if (t.run) {
      t.run = false;
      t.lines.push(["", "^C"]);
      later(0, bottom);
    } else if (t.k === "sub") {
      t.stopped = true;
      const r = U.runs[t.of];
      r.helpers = r.helpers.filter((h) => h.name !== t.n);
    } else for (const r of Object.values(U.runs)) r.procs = r.procs.filter((n) => n !== t.n);
  },
  wide() {
    U.wide = !U.wide;
  },
  keep() {
    keep(ofFile());
    U.step = null;
  },
  undoAll() {
    put_back(ofFile());
    U.step = null;
  },
  before() {
    U.before = ofFile();
  },
  now() {
    U.before = null;
  },
  next() {
    const f = FILES[ofFile()],
      l = f.blocks?.filter((b) => b.was !== undefined) ?? [];
    if (!l.length) return $("[data-ch]", $("#body"))?.scrollIntoView({ block: "center", behavior: "smooth" });
    U.step = l[(l.findIndex((b) => b.id === U.step) + 1) % l.length].id;
    later(0, () => lookAt(U.step));
  },
  zoomIn() {
    U.zoom = Math.min(3, (U.zoom ?? 1) + 0.25);
  },
  zoomOut() {
    U.zoom = Math.max(0.5, (U.zoom ?? 1) - 0.25);
  },
  zoomFit() {
    U.zoom = 1;
  },
});
/* R2c: the browser's popovers, the Files tab's actions, and the keys of both. */
Object.assign(RIGHT, { dls: 1, webMore: 1, site: 1 });
const tab_ = () => tools().l[tools().at];
Object.assign(POPS, {
  site: () => {
    const c = $("#body .addr .schip"),
      m = $("#body .addr .wmore");
    if (c && m) {
      const a = c.getBoundingClientRect();
      from = new DOMRect(a.left, a.top, m.getBoundingClientRect().right - a.left, a.height);
    }
    const h = U.of,
      loc = /^localhost/.test(h),
      set = PERM4.some((p) => permAt(h, p) !== "Ask");
    return `<div class="wsite"><header><span class="box">${ic(loc ? "laptop" : "lock", 15)}</span><b>${loc ? "This page runs on this Mac" : "Connection is secure"}</b></header>${hd("Permissions")}${PERM4.map((p) => `<div class="wperm"><span class="lead">${ic(SITE[p], 15)}</span><b>${p}</b>${seg("web.p." + p)}</div>`).join("")}<hr>${mi('data-act="sitesAll"', "sliders-horizontal", "All site permissions")}${set ? mi('data-act="sitePermsReset"', "rotate-cw", "Reset permissions") : ""}</div>`;
  },
  dls: () => {
    const m = $("#body .addr .wmore");
    if (m) from = m.getBoundingClientRect();
    const l = U.dls ?? [],
      end = l.some((d) => d.st !== "run");
    return `<div class="dls"><header>${hd("Downloads")}${press("dlClear", "Clear", "", end ? "" : "disabled", { k: "quiet", sm: true })}</header>${l.length ? `<div class="scroll">${l.map(dlRow).join("")}</div>` : `<p class="dnone">Nothing downloaded</p>`}</div>`;
  },
  webMore: () => {
    const t = tab_(),
      z = t.zoom ?? 1;
    return `<div class="wzoom"><span class="lead">${ic("zoom-in", 15)}</span><b>Zoom</b>${btn("webZoomOut", "minus", "Zoom out", z <= 0.5 ? "disabled" : "", 14)}<button type="button" class="wpct" data-act="webZoom0" title="Reset zoom">${Math.round(z * 100)}%</button>${btn("webZoomIn", "plus", "Zoom in", z >= 2 ? "disabled" : "", 14)}</div><hr>${t.u ? mi('data-act="webCopy"', "copy", "Copy address") : ""}${mi('data-act="histOpen"', "history", "History")}${U.dls?.length ? mi('data-pop="dls"', "download", "Downloads", { end: dlNow() < 0 ? "" : `<small>${dlNow()}%</small>` }) : ""}${t.u ? mi('data-act="sitesAll"', "sliders-horizontal", "Site permissions") : ""}`;
  },
});
/* In these popovers a choice is made in place: the popover stays open on what changed. */
const STAY = ["dlStop", "dlAgain", "dlClear", "webZoomIn", "webZoomOut", "webZoom0"];
document.addEventListener(
  "click",
  (e) => {
    const b = e.target.closest("#over button:not([disabled])");
    if (!b) return;
    const d = b.dataset;
    if (d.set?.startsWith("web.p.")) setVal(d.set, d.v);
    else if (STAY.includes(d.act)) ACT[d.act](null, b);
    else return;
    e.stopPropagation();
    draw();
  },
  true,
);
const dlBy = (b) => U.dls?.find((d) => d.id === +b.dataset.id);
Object.assign(ACT, {
  letGo() {
    U.mine = "stop";
  },
  alerts() {
    const t = tab_(),
      h = host(t.u),
      p = permAt(h, "Notifications");
    if (t.alerts) t.alerts = false;
    else if (p === "Allow") t.alerts = true;
    else if (p === "Block") toast("Notifications are blocked for this site");
    else U.wants = { t: t.key, h, p: "Notifications" };
  },
  locate() {
    const t = tab_(),
      h = host(t.u);
    if (permAt(h, "Location") === "Block") toast("Location is blocked for this site");
    else U.wants = { t: t.key, h, p: "Location" };
  },
  wantsYes() {
    const w = U.wants,
      t = tab_();
    permSet(w.h, w.p, "Allow");
    if (w.p === "Notifications") t.alerts = true;
    U.wants = null;
  },
  wantsNo() {
    permSet(U.wants.h, U.wants.p, "Block");
    U.wants = null;
  },
  wantsShut() {
    U.wants = null;
  },
  sitePermsReset() {
    const l = PX().sites,
      i = l.findIndex((s) => s.n === U.of);
    if (i >= 0) l.splice(i, 1);
  },
  sitesAll() {
    const h = U.pop === "site" ? U.of : host(tab_().u),
      i = PX().sites.findIndex((s) => s.n === h);
    ACT.settings();
    U.page = i >= 0 ? `browser/${i}` : "browser";
  },
  dlGet(q, b) {
    const n = b.dataset.n;
    if (!U.dls?.some((d) => d.st === "run" && DLS[n] && d.n === n)) dlStart(n);
  },
  dlStop(q, b) {
    const d = dlBy(b);
    if (d) Object.assign(d, { st: "stop", k: null });
  },
  dlAgain(q, b) {
    const d = dlBy(b);
    if (d) dlStart(d.n, d);
  },
  dlClear() {
    U.dls = U.dls.filter((d) => d.st === "run");
    if (!U.dls.length) U.pop = null;
  },
  dlOpen(q, b) {
    const d = dlBy(b);
    if (d && FILES[d.n]) open(file(d.n));
  },
  dlShow(q, b) {
    const d = dlBy(b);
    if (!d || !FILES[d.n]) return;
    U.of = d.n;
    ACT.reveal();
  },
  webZoomIn() {
    const t = tab_();
    t.zoom = Math.min(2, (t.zoom ?? 1) + 0.1);
  },
  webZoomOut() {
    const t = tab_();
    t.zoom = Math.max(0.5, (t.zoom ?? 1) - 0.1);
  },
  webZoom0() {
    tab_().zoom = 1;
  },
  webCopy() {
    copied("https://" + tab_().u, "URL");
  },
  histOpen() {
    const s = tools(),
      i = s.l.findIndex((x) => x.key === "p:history");
    if (i >= 0) s.at = i;
    else open(page("History", "history"));
  },
  histDrop(q, b) {
    WH().splice(+b.dataset.i, 1);
  },
  histClear() {
    if (!U.hsure) return void (U.hsure = true);
    U.whist = [];
    U.hsure = false;
    U.hq = "";
  },
  fsearch() {
    U.fsearch = !U.fsearch;
    if (U.fsearch) later(0, () => $('#body [data-box="files.q"]')?.focus());
  },
  fcase() {
    U.fcase = !U.fcase;
  },
  fword() {
    U.fword = !U.fword;
  },
  fcollapse() {
    for (const n in FILES) if (FILES[n].folder) U.shutf[FILES[n].folder] = 1;
  },
  fhit(q, b) {
    const n = b.dataset.n,
      id = b.dataset.b;
    open(file(n));
    if (!id) return;
    if (FILES[n].rows) return void (U.cell = id);
    later(0, () => {
      lookAt(id);
      const e = $(`#body [data-b="${id}"]`);
      if (!e) return;
      e.dataset.hit = "";
      setTimeout(() => delete e.dataset.hit, 1600);
    });
  },
  diffOf(q, b) {
    U.diff = b.dataset.n;
    open(file(U.diff));
  },
  showDiff() {
    U.diff = ofFile();
    U.before = null;
  },
  diffOff() {
    U.diff = null;
  },
  undoOf(q, b) {
    put_back(b.dataset.n);
  },
  keepOf(q, b) {
    keep(b.dataset.n);
  },
  undoEvery() {
    for (const n of Object.keys(FILES).filter((n) => changed(FILES[n]))) put_back(n);
  },
  keepEvery() {
    for (const n of Object.keys(FILES).filter((n) => changed(FILES[n]))) keep(n);
  },
});
/* Keys: Escape puts away a page's question (it asks again next time), the search, a diff; arrows walk the file tree. */
document.addEventListener(
  "keydown",
  (e) => {
    const k = e.key,
      t = e.target;
    if (k === "Escape" && !U.pop && !dlg()) {
      const c = tools().l[tools().at];
      if (U.wants && c?.key === U.wants.t) U.wants = null;
      else if (t.closest?.("#body .xfind")) U.fsearch = false;
      else if (U.hsure) U.hsure = false;
      else if (c?.k === "file" && U.diff === c.n) U.diff = null;
      else return;
      e.stopPropagation();
      return draw();
    }
    if (!t.closest?.("#body .tree") || !t.matches(".row") || !/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(k)) return;
    const l = $$("#body .tree .row").filter((r) => !r.closest(".dir:not([data-open]) .fold")),
      i = l.indexOf(t),
      dir = t.dataset.dir,
      shut = dir && U.shutf[dir];
    e.preventDefault();
    e.stopPropagation();
    if (k === "ArrowRight" && dir) return shut ? t.click() : l[i + 1]?.focus();
    if (k === "ArrowLeft") {
      if (dir && !shut) return t.click();
      return t.closest(".dir")?.querySelector(":scope > .row")?.focus();
    }
    const j = k === "Home" ? 0 : k === "End" ? l.length - 1 : i + (k === "ArrowDown" ? 1 : k === "ArrowUp" ? -1 : 0);
    l[Math.max(0, Math.min(l.length - 1, j))]?.focus();
  },
  true,
);
