// PROTOTYPE, throwaway. The sidebar: workspace, search and add, places, bots and sessions, update and usage.
const on = (x) => (cur().id === x.id && inChats() && !sideLitKid() ? 'aria-current="page"' : "");
/* R2b. A subagent opened from its row lights that row alone, while it is the panel's open tab; its parent shows no light. */
const sideLitKid = () => {
  const k = U.sideLit,
    s = k && inChats() && (U.panel || U.over) ? tools() : null;
  return s && cur().id === k.of && s.l[s.at]?.key === k.key ? k : null;
};
/* R2b. What a row's light says. Folded, a row with subagents says the loudest of them and itself:
   blue (it waits for you) before red, then working, so a fold never hides what you can act on. */
const LOUD = { ask: 0, stop: 1, work: 2, new: 3 };
/* Subagents show under their row when one of them needs you, else folded; after that the row keeps what it was given. */
const sideKids = (x) => U.runs?.[x.id]?.helpers ?? [],
  sideFolded = (x) => ((U.kids ??= {})[x.id] ??= !sideKids(x).some((h) => h.w === "ask" || h.w === "stop")),
  sideLoud = (x) => {
    const l = [x.what, ...(sideFolded(x) ? sideKids(x).map((h) => (h.w === "done" ? "" : (h.w ?? "work"))) : [])].filter(Boolean);
    return l.sort((a, b) => LOUD[a] - LOUD[b])[0] ?? "";
  };
const DOTS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>`,
  VIEWS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18M7 12h10M10 18h4"/></svg>`;
/* A bot or a session: the row, a ⋯ that comes over its end on hover (it never moves the row), and, under it, its subagents.
   Renaming draws the same row with the name as a field, in the name's own place. */
const row = (x) => {
  const id = esc(x.id),
    kids = x.kind === "session" || !faced() ? sideKids(x) : [],
    w = sideLoud(x),
    head =
      U.ren === x.id
        ? `<div class="row ren" ${on(x)}><span class="lead">${mark(x)}</span><input class="rn" data-ren="${id}" value="${esc(x.name)}" aria-label="Name" spellcheck="false" autocomplete="off"><span class="tail"></span></div>`
        : rowOf(`data-open="${id}" ${on(x)} ${wants(x) ? "data-new" : ""} ${sideSel.has(x.id) ? "data-sel" : ""} data-name="${esc(x.name)}" ${kids.length ? `aria-expanded="${!sideFolded(x)}"` : ""}`, mark(x), x.name, {
            end: window.sysTail?.(x) ?? (cur().id === x.id && w !== "work" && !sideFolded(x) ? "" : sign(w)),
          }),
    menu = U.pop === "rowmenu" && U.of === x.id;
  return `<div class="sr" data-k="${id}" ${x.kind === "bot" ? "data-bot" : ""}><div class="rh">${head}${
    kids.length && U.ren !== x.id
      ? `<button type="button" class="sfold" data-act="sideFold" data-of="${id}" tabindex="-1" aria-label="${sideFolded(x) ? "Show" : "Hide"} subagents">${ic(sideFolded(x) ? "chevron-right" : "chevron-down", 14)}</button>`
      : ""
  }${U.ren === x.id ? "" : `<button type="button" class="sdots" data-pop="rowmenu" data-of="${id}" tabindex="-1" aria-haspopup="menu" aria-expanded="${menu}" aria-label="More for ${esc(x.name)}">${DOTS}</button>`}</div>${
    kids.length && !sideFolded(x)
      ? `<div class="kids">${kids
          .map((h, i) =>
            rowOf(`data-act="sideSub" data-of="${id}" data-i="${i}" data-k="${id}:${esc(h.name)}" data-name="${esc(h.name)}" ${h.w === "done" ? "data-done" : ""}`, mark({ kind: "session", by: h.by }), h.name, {
              c: "kid",
              on: sideLitKid()?.of === x.id && sideLitKid().key === "sub:" + h.name,
              end: h.w === "done" ? "" : sign(h.w ?? "work"),
            }),
          )
          .join("")}</div>`
      : ""
  }</div>`;
};
/* Show more and show less read the same: a chevron that points where the list goes. */
const more = (act, open) =>
  rowOf(`data-act="${act}" aria-expanded="${!!open}"`, ic(open ? "chevron-up" : "chevron-down"), open ? "Show less" : "Show more", {
    c: "more",
  });
function side() {
  const n = space().name,
    bad = home().services.some((x) => x.bad),
    stop = (k) => (k === "services" && bad ? sign("stop") : "");
  put(
    $("#who"),
    `<div class="whose"><button type="button" class="proj" data-pop="spaces" aria-haspopup="menu" aria-expanded="${U.pop === "spaces"}" aria-label="${esc(n)}, change workspace">${tile(space(), 24)}<b>${esc(n)}</b>${ic("chevron-down", 13)}</button>${btn("space", "sliders-horizontal", "Workspace settings")}</div><div class="line"><button class="field" data-act="find">${ic("search", 15)}Search</button><button class="add" data-pop="add" aria-haspopup="menu" aria-label="New" title="New" aria-expanded="${U.pop === "add"}">${ic("plus")}</button></div>`,
  );
  put(
    $("#nav"),
    ["library", "routines", "services"]
      .map(
        (k) =>
          rowOf(`data-place="${k}"`, ic(PLACES[k][0]), PLACES[k][1], { on: U.place === k && !prefs(), end: stop(k) }),
      )
      .join(""),
  );
  put($("#prefs"), prefsNav());
  put($("#list"), here(), U.ws);
  put(
    $("#foot"),
    `${window.sysCard?.() ?? (U.update ? `<div class="card up">${ic("circle-arrow-up", 16)}<b>Update ready</b>${press("restart", "Restart", "", "", { k: "quiet", sm: true, tone: "info" })}</div>` : "")}<div class="last">${usageBtn("flat")}<span class="gap"></span>${btn("settings", "settings", "Settings")}</div>`,
  );
}
/* R2b. Sessions: pinned ones first, apart; then grouped by what they need (or not), in the order chosen.
   A long list shows 12 and Show more, but never hides one that is open or wants something: those count and stay. */
const GROUPS = [
  ["Needs you", (x) => x.what === "ask" || x.what === "stop"],
  ["Working", (x) => x.what === "work"],
  ["Unread", (x) => x.what === "new"],
  ["Idle", () => true],
];
let sideIn = false,
  sideFresh = false,
  sideStale = false;
const sideHold = {};
const sideWay = () => (U.sideView ??= { group: "none", order: "updated" });
/* While the pointer is on the list, or a row's menu or field is open, rows keep their places: what comes in goes last in its group.
   What the person does (pin, delete, rename, a view) is shown at once. */
const sideHeld = (key, next, alive) => {
  const prev = sideHold[key],
    keep = prev && !sideFresh && (sideIn || U.pop === "rowmenu" || !!U.ren),
    out = keep ? [...prev.filter((e) => alive.has(e.id)), ...next.filter((e) => !prev.some((p) => p.id === e.id))] : next;
  if (keep) sideStale = out.map((e) => e.id + e.g).join() !== next.map((e) => e.id + e.g).join();
  sideHold[key] = out;
  return out;
};
/* Last updated: a session goes to the top when it starts working, asking or failing, or something new is said in it.
   Reading it moves nothing. What was there at the start keeps the order it came in. */
const sideTick = {},
  sideBorn = new Set();
let sideClock = 0;
const sideNewest = (sessions) => {
  const born = !sideBorn.has(U.ws);
  sideBorn.add(U.ws);
  for (const x of sessions) {
    const n = x.msgs?.length,
      p = sideTick[x.id];
    if (!p) sideTick[x.id] = { n, w: x.what, t: born ? 0 : ++sideClock };
    else {
      if ((x.what && x.what !== p.w) || (n > p.n && p.n !== undefined)) p.t = ++sideClock;
      p.n = n;
      p.w = x.what;
    }
  }
  return sessions
    .map((x, i) => [x, i])
    .sort((a, b) => sideTick[b[0].id].t - sideTick[a[0].id].t || a[1] - b[1])
    .map(([x]) => x);
};
function sessionRows(all) {
  const v = sideWay(),
    sessions = v.order === "updated" ? sideNewest(all) : all,
    byName = (a, b) => a.name.localeCompare(b.name),
    l = sessions.filter((x) => !x.pinned),
    pins = sessions.filter((x) => x.pinned),
    by = new Map(sessions.map((x) => [x.id, x])),
    grouped = v.group === "status",
    gi = (g) => GROUPS.findIndex((x) => x[0] === g);
  if (v.order === "name") {
    l.sort(byName);
    pins.sort(byName);
  }
  let next = l.map((x) => ({ id: x.id, g: grouped ? GROUPS.find(([, f]) => f(x))[0] : "" }));
  if (grouped) next.sort((a, b) => gi(a.g) - gi(b.g));
  const long = l.length > 14;
  if (long && !U.allSessions) {
    let n = 0;
    next = next.filter((e) => {
      const x = by.get(e.id),
        k = n < 12 || !!x.what || cur().id === x.id;
      if (k) n++;
      return k;
    });
  }
  const hid = l.length - next.length,
    out = sideHeld(`${U.ws}|${v.group}|${v.order}|${!!U.allSessions}`, next, new Set(l.map((x) => x.id))),
    gs = new Map();
  for (const e of out) (gs.get(e.g) ?? gs.set(e.g, []).get(e.g)).push(e);
  const list = [...gs]
    .sort((a, b) => gi(a[0]) - gi(b[0]))
    .map(([g, es]) => (g ? `<h3 class="sg" data-k="sg:${g}">${g}</h3>` : "") + es.map((e) => row(by.get(e.id))).join(""))
    .join("");
  const odd = v.group !== "none" || v.order !== "updated",
    view =
      sessions.length > 1
        ? `<button type="button" class="sq vw" data-pop="sideview" aria-haspopup="menu" aria-expanded="${U.pop === "sideview"}" aria-label="Group and order sessions" title="Group and order" ${odd ? "data-odd" : ""}>${VIEWS}</button>`
        : "";
  return {
    pins: pins.length ? hd("Pinned", "nav") + pins.map(row).join("") : "",
    head: `<div class="sh" data-k="sh">${hd("Sessions", "nav")}${view}</div>`,
    rows: list + (long && (hid || U.allSessions) ? more("allSessions", U.allSessions) : ""),
  };
}
function here() {
  const { bots, sessions } = bag(U.ws),
    faces = faced(),
    max = faces ? 9 : 5,
    cut = max - 1;
  U.keep ??= {};
  const k = (U.keep[U.ws + cut] ??= new Set([...new Set([...bots.filter((b) => b.what), ...bots])].slice(0, cut).map((b) => b.id))),
    bs = U.allBots || bots.length <= max ? bots : bots.filter((b) => k.has(b.id)),
    cutB = bots.length > max;
  const people = faces
    ? `<div class="faces">${bs.map((x) => `<button data-open="${esc(x.id)}" ${on(x)} data-name="${esc(x.name)}" data-bot aria-haspopup="menu"${faceAway(x)}><span class="f">${face(x, 36)}${x.what === "work" || cur().id === x.id ? "" : sign(x.what)}</span><span>${esc(x.name)}</span></button>`).join("")}${cutB ? `<button data-act="allBots" aria-expanded="${!!U.allBots}"><span class="f"><i class="box" data-round style="--z:36px">${ic(U.allBots ? "chevron-up" : "chevron-down", 15)}</i></span><span>${U.allBots ? "Less" : "More"}</span></button>` : ""}</div>`
    : bs.map(row).join("") + (cutB ? more("allBots", U.allBots) : "");
  const first = (a, n) => addRow(`data-act="${a}"`, n),
    s = sessionRows(sessions);
  sideFresh = false;
  return `${hd("Bots", "nav")}${bots.length ? people : first("newBot", "Add your first bot")}${s.pins}${s.head}${sessions.length ? s.rows : first("session", "Start your first session")}`;
}
/* Search and add */
/* What the + makes, in this workspace; a new workspace comes last, apart. */
const NEW = [
  ["session", "square-pen", "New session"],
  ["newBot", "bot", "New bot"],
  ["routine", "routines", "New routine"],
  ["service", "layers", "New service"],
  ["newWorkspace", "layout-grid", "New workspace"],
];
/* A face whose machine is off is dimmed in its place, and says so in its tooltip; one paused says until when. Nothing moves. */
const faceAway = (x) => {
  if (window.sysTail?.(x) === undefined) return "";
  const m = typeof sysMac === "function" ? sysMac(x) : null,
    off = !!m && !m.up,
    t = off ? `${m.n} is off${m.seen ? `, last seen ${m.seen}` : ""}` : x.wake ? `Paused until ${x.wake}` : "";
  return `${off ? " data-away" : ""}${t ? ` data-say="${esc(t)}" data-tip="${esc(t)}" aria-label="${esc(`${x.name}, ${t}`)}"` : ""}`;
};
/* Usage: a ring per provider with what is left, and its popover */
/* Only the providers signed in to (the accounts in Settings, as R2e's first run reads them): none on a first run, so no rings. */
const signedPlans = () => {
  const a = typeof PX === "function" ? PX().agents : null;
  return a ? plans().filter((p) => a.some((g) => g.by === p.by && g.accounts.length)) : plans();
};
const usageBtn = (way) => {
  const l = signedPlans();
  if (!l.length) return "";
  return `<button class="usage ${way}" data-pop="usage" aria-haspopup="dialog" aria-expanded="${U.pop === "usage"}" aria-label="${l.map((p) => `${p.name}, ${p.now[0]}% left`).join(". ")}">${l.map((p) => `<span class="use1">${ring(p.now[0], logo(p.by, 12), 26)}${way === "up" || l.length > 3 ? "" : `<em ${low(p.now[0])}>${p.now[0]}%</em>`}</span>`).join("")}</button>`;
};
/* Per provider: its name and plan, what is left now and when it resets, and a warning only when it will run out first. */
const usage = () =>
  `${plans()
    .map(
      ({ by, name, plan, now: [p, , at, out] }) =>
        `<section class="prov"><div class="ph">${logo(by, 15)}<b>${name}</b><small>${plan}</small><em ${low(p)}>${p}% left</em></div>${meter(p)}<div class="pf"><small>Resets at ${at}</small>${out ? `<small data-warn>${out}</small>` : ""}</div></section>`,
    )
    .join("")}<hr>${mi('data-page="usage"', "", "Usage settings", { end: ic("chevron-right", 13) })}`;
/* Workspaces */
const spaces = () =>
  `<div class="scroll" data-sort>${D.spaces.map((w) => mi(`data-ws="${esc(w.id)}" data-k="${esc(w.id)}"`, tile(w, 24), w.name, { c: "ws", on: w.id === U.ws })).join("")}</div><hr>${mi('data-act="newWorkspace"', "plus", "New workspace")}`;
/* Workspaces are put in order by dragging them: the row lifts and follows the hand, the others make room where it will land,
   and nothing is redrawn until it lands. Escape puts everything back. */
document.addEventListener("pointerdown", (e) => {
  const row = e.button === 0 && e.target.closest(".ws");
  if (!row) return;
  const box = row.parentElement,
    all = $$(".ws", box),
    at = all.indexOf(row),
    h = row.offsetHeight,
    y0 = e.clientY + box.scrollTop;
  let to = at,
    on = false;
  const slide = (d) => {
    to = Math.max(0, Math.min(all.length - 1, at + Math.round(d / h)));
    row.style.transform = `translateY(${d}px) scale(1.02)`;
    all.forEach((x, i) => {
      if (x !== row)
        x.style.transform = i > at && i <= to ? `translateY(${-h}px)` : i < at && i >= to ? `translateY(${h}px)` : "";
    });
  };
  const move = (m) => {
    const dy = m.clientY + box.scrollTop - y0;
    if (!on) {
      if (Math.abs(dy) < 5) return;
      on = true;
      tip(null);
      box.dataset.moving = "";
      row.dataset.held = "";
      document.body.dataset.grabbing = "";
    }
    const r = box.getBoundingClientRect();
    if (m.clientY > r.bottom - 24) box.scrollTop += 8;
    if (m.clientY < r.top + 24) box.scrollTop -= 8;
    slide(Math.max(-at * h, Math.min((all.length - 1 - at) * h, dy)));
  };
  const end = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    removeEventListener("keydown", key, true);
    delete document.body.dataset.grabbing;
  };
  const settle = (keep) => {
    delete row.dataset.held;
    row.style.transform = `translateY(${(to - at) * h}px)`;
    setTimeout(
      () => {
        delete box.dataset.moving;
        all.forEach((x) => (x.style.transform = ""));
        if (keep && to !== at) {
          const [w] = D.spaces.splice(at, 1);
          D.spaces.splice(to, 0, w);
        }
        draw();
      },
      calm.matches ? 0 : 200,
    );
  };
  /* Escape while dragging: the row goes home and the menu stays open. */
  const key = (k) => {
    if (k.key !== "Escape" || !on) return;
    k.stopPropagation();
    k.preventDefault();
    end();
    eat();
    slide(0);
    settle(false);
  };
  const eat = () =>
    addEventListener(
      "click",
      (c) => {
        c.stopPropagation();
        c.preventDefault();
      },
      { capture: true, once: true },
    );
  const up = () => {
    end();
    if (!on) return;
    eat();
    settle(true);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  addEventListener("keydown", key, true);
});
/* R2b. A row's own menu: on a right click, at the pointer; from its ⋯, under it; from the keyboard (the menu key, Shift F10), under the row. */
let sideBack = null;
const sideRowEl = (id) => $(`#side [data-open="${CSS.escape(id)}"]`);
const sideMenu = (id, at, keys) => {
  shut();
  lastPop = null;
  $("#over").innerHTML = "";
  U.pop = "rowmenu";
  U.of = id;
  from = at;
  sideBack = keys ? id : null;
  draw();
  if (keys) $("#over .float:not(.out) .item")?.focus();
};
document.addEventListener("contextmenu", (e) => {
  const t = e.target.closest('#side [data-open^="b:"], #side [data-open^="s:"]');
  if (!t || !item(t.dataset.open)) return;
  e.preventDefault();
  const r = t.getBoundingClientRect();
  sideMenu(t.dataset.open, new DOMRect(e.clientX, r.top, 0, r.height));
});
/* Renaming: Enter or leaving the field keeps a new name; Escape, or nothing typed, keeps the old one. */
const sideFocusName = () =>
  setTimeout(() => {
    const i = $("#list .rn");
    i?.focus();
    i?.select();
  }, 0);
const sideRenamed = (save, keys) => {
  const id = U.ren;
  if (!id) return;
  const v = $("#list .rn")?.value.trim(),
    x = item(id);
  U.ren = null;
  if (save && x && v && v !== x.name) {
    x.name = v;
    sideFresh = true;
  }
  draw();
  if (keys) sideRowEl(id)?.focus();
};
document.addEventListener("focusout", (e) => {
  if (e.target.matches?.(".rn")) sideRenamed(true);
});
/* Deleting: gone at once, with their tabs, and one toast that puts them all back. */
const sideDelete = (ids) => {
  ids = [ids].flat();
  const B = bag(U.ws),
    s = T(),
    before = s.l.slice(),
    at0 = s.at,
    gone = [];
  for (const id of ids) {
    const l = id.startsWith("b:") ? B.bots : B.sessions,
      i = l.findIndex((x) => x.id === id);
    if (i >= 0) gone.push({ l, i, x: l.splice(i, 1)[0] });
  }
  if (!gone.length) return;
  const del = new Set(gone.map((g) => g.x.id)),
    tabs = s.l.flatMap((t, j) => (del.has(t.id) ? [[j, t]] : []));
  for (const [j] of tabs.toReversed()) drop(s, j, blank);
  const after = s.l.slice();
  if (del.has(U.ren)) U.ren = null;
  sideSel.clear();
  sideFresh = true;
  seen();
  toastAct(gone.length > 1 ? `Deleted ${gone.length} sessions` : `Deleted “${gone[0].x.name}”`, "Undo", () => {
    for (const { l, i, x } of gone.toReversed()) if (!l.includes(x)) l.splice(Math.min(i, l.length), 0, x);
    if (s.l.length === after.length && s.l.every((t, j) => t === after[j])) {
      s.l = before;
      s.at = at0;
    } else for (const [j, t] of tabs) s.l.splice(Math.min(j, s.l.length), 0, t);
    sideFresh = true;
    draw();
  });
};
/* R2b. Several sessions at once: ⌘ or Ctrl click adds or takes one, Shift click takes the run from the last one clicked.
   Their menu and the Delete key then act on all of them. A plain click, Escape, or a click elsewhere lets them go. */
const sideSel = new Set();
let sideAnchor = null;
const sideMany = (id) => sideSel.size > 1 && sideSel.has(id);
document.addEventListener(
  "click",
  (e) => {
    const r = e.target.closest?.("#side [data-open]");
    if (!r || e.target.closest(".sdots, .sfold")) {
      if (sideSel.size && !e.target.closest?.("#over")) {
        sideSel.clear();
        draw();
      }
      return;
    }
    U.sideLit = null;
    const id = r.dataset.open;
    if (!(e.metaKey || e.ctrlKey || e.shiftKey) || !id.startsWith("s:")) {
      if (sideSel.size) sideSel.clear();
      sideAnchor = id;
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!sideSel.size && cur().id?.startsWith("s:")) sideSel.add(cur().id);
    if (e.shiftKey) {
      const l = $$('#list [data-open^="s:"]').map((b) => b.dataset.open),
        a = l.indexOf(sideAnchor ?? cur().id),
        b = l.indexOf(id);
      if (!(e.metaKey || e.ctrlKey)) sideSel.clear();
      for (const k of a < 0 ? [id] : l.slice(Math.min(a, b), Math.max(a, b) + 1)) sideSel.add(k);
    } else {
      if (sideSel.has(id)) sideSel.delete(id);
      else sideSel.add(id);
      sideAnchor = id;
    }
    draw();
  },
  true,
);
/* The keys of a row: the menu key or Shift F10 for its menu, F2 to rename (a bot opens its settings), Delete, and ← → to fold.
   In its menus the arrows go from item to item. */
addEventListener("keydown", (e) => {
  const t = e.target,
    k = e.key;
  if (t.matches?.(".rn")) {
    if (k === "Enter" || k === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      sideRenamed(k === "Enter", true);
    }
    return;
  }
  if (["rowmenu", "sideview", "add"].includes(U.pop)) {
    if (/^(ArrowDown|ArrowUp|Home|End)$/.test(k)) {
      const l = $$("#over .float:not(.out) .item");
      if (!l.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const i = l.indexOf(document.activeElement),
        d = k === "ArrowUp" || k === "End" ? -1 : 1,
        n = k === "Home" ? 0 : k === "End" ? l.length - 1 : i < 0 ? (d > 0 ? 0 : l.length - 1) : (i + d + l.length) % l.length;
      l[n].focus();
      glide(l[n].closest(".float"), l[n]);
    } else if (k === "Escape" && sideBack) {
      const id = sideBack;
      sideBack = null;
      setTimeout(() => sideRowEl(id)?.focus(), 0);
    } else if (k === "Escape" && U.pop === "add") {
      const b = $('[data-pop="add"][aria-expanded="true"]');
      setTimeout(() => b?.isConnected && b.focus(), 0);
    }
    return;
  }
  const r = t.closest?.("#side [data-open]"),
    id = r?.dataset.open,
    x = id && /^[bs]:/.test(id) ? item(id) : null;
  if (!x || e.altKey) return;
  if (k === "Escape" && sideSel.size) {
    sideSel.clear();
    draw();
  } else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) {
    e.preventDefault();
    const b = r.getBoundingClientRect();
    sideMenu(id, new DOMRect(b.left + 28, b.top, 0, b.height), true);
  } else if (k === "F2") {
    e.preventDefault();
    if (x.kind === "bot") ACT.editBot(id);
    else {
      U.ren = id;
      sideFocusName();
    }
    draw();
  } else if (k === "Delete" || (k === "Backspace" && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    const many = sideMany(id) ? [...sideSel] : [id],
      l = $$("#list [data-open]").filter((b) => b === r || !many.includes(b.dataset.open)),
      nx = l[l.indexOf(r) + 1] ?? l[l.indexOf(r) - 1];
    sideDelete(many);
    draw();
    (nx && sideRowEl(nx.dataset.open))?.focus();
  } else if ((k === "ArrowLeft" || k === "ArrowRight") && sideKids(x).length && r.closest("#list .sr")) {
    e.preventDefault();
    U.kids ??= {};
    U.kids[id] = k === "ArrowLeft";
    draw();
  }
}, true);
/* Leaving the list lets held rows go where they belong. */
document.addEventListener("pointerover", (e) => {
  const n = !!e.target.closest?.("#list");
  if (n === sideIn) return;
  sideIn = n;
  if (!n && sideStale) {
    sideStale = false;
    draw();
  }
});
/* Hover never sticks after moving somewhere: what was under a still pointer when the place changed
   (a menu closing over a row, a key) is not lit until the pointer moves again. */
const still = { x: 0, y: 0 };
const hush = () => $("#side")?.setAttribute("data-still", "");
addEventListener("pointermove", (m) => {
  if (Math.abs(m.clientX - still.x) + Math.abs(m.clientY - still.y) < 3) return;
  still.x = m.clientX;
  still.y = m.clientY;
  $("#side")?.removeAttribute("data-still");
});
addEventListener(
  "click",
  (c) => {
    still.x = c.clientX;
    still.y = c.clientY;
    if (!c.target.closest?.("#side")) hush();
  },
  true,
);
addEventListener("keydown", (k) => k.key !== "Tab" && hush(), true);
Object.assign(ABOVE, { usage: 1 });
Object.assign(RIGHT, { add: 1, sideview: 1 });
Object.assign(POPS, {
  usage,
  spaces,
  add: () =>
    NEW.map((n) => mi(`data-act="${n[0]}"`, n[1], n[2]))
      .toSpliced(-1, 0, "<hr>")
      .join(""),
  rowmenu: () => {
    const x = item(U.of);
    if (!x) return "";
    const a = (n) => `data-act="${n}" data-of="${esc(x.id)}"`;
    if (sideMany(x.id)) {
      const n = [...sideSel].filter((id) => item(id)).length,
        unread = [...sideSel].some((id) => item(id)?.what === "new");
      return `${unread ? mi(a("sideRead"), "check-check", "Mark as read") + "<hr>" : ""}${mi(a("sideDel"), "trash-2", `Delete ${n} sessions`)}`;
    }
    const read = x.what === "new" ? mi(a("sideRead"), "check-check", "Mark as read") : "";
    return x.kind === "bot"
      ? `${mi(`data-act="editBot" data-bot="${esc(x.id)}"`, "pen-line", "Edit bot")}${read}<hr>${mi(a("sideDel"), "trash-2", "Delete")}`
      : `${read}${mi(a("sideRename"), "pen-line", "Rename")}${mi(a("sidePin"), x.pinned ? "pin-off" : "pin", x.pinned ? "Unpin" : "Pin")}<hr>${mi(a("sideDel"), "trash-2", "Delete")}`;
  },
  sideview: () => {
    const v = sideWay();
    return `${hd("Group by")}${mi('data-act="sideView" data-g="none"', "", "None", { on: v.group === "none" })}${mi('data-act="sideView" data-g="status"', "", "Status", { on: v.group === "status" })}<hr>${hd("Order by")}${mi('data-act="sideView" data-o="updated"', "", "Last updated", { on: v.order === "updated" })}${mi('data-act="sideView" data-o="name"', "", "Name", { on: v.order === "name" })}`;
  },
});
Object.assign(ACT, {
  find() {
    U.pop = "find";
  },
  allBots() {
    U.allBots = !U.allBots;
  },
  allSessions() {
    U.allSessions = !U.allSessions;
  },
  session() {
    ACT.tab();
  },
  sideFold(q, b) {
    U.kids ??= {};
    U.kids[b.dataset.of] = !U.kids[b.dataset.of];
  },
  sideSub(q, b) {
    const of = b.dataset.of,
      h = U.runs[of]?.helpers[+b.dataset.i];
    if (!h) return;
    show(it(of));
    open({ k: "sub", n: h.name, by: h.by, of, key: "sub:" + h.name });
    U.sideLit = { of, key: "sub:" + h.name };
  },
  sideRename(q, b) {
    U.ren = b.dataset.of;
    sideFocusName();
  },
  sidePin(q, b) {
    const x = item(b.dataset.of);
    if (x) x.pinned = !x.pinned;
    sideFresh = true;
  },
  sideDel(q, b) {
    sideDelete(sideMany(b.dataset.of) ? [...sideSel] : b.dataset.of);
  },
  sideRead(q, b) {
    for (const id of sideMany(b.dataset.of) ? [...sideSel] : [b.dataset.of]) if (item(id)?.what === "new") item(id).what = "";
  },
  sideView(q, b) {
    const v = sideWay();
    if (b.dataset.g) v.group = b.dataset.g;
    if (b.dataset.o) v.order = b.dataset.o;
    sideFresh = true;
  },
});
/* A name tells itself only when it is cut: then the tooltip holds the whole name. A face that is away (data-say) always says why, after the name when the name is cut. */
document.addEventListener(
  "mouseover",
  (e) => {
    const b = e.target.closest?.("#side [data-name]"),
      t = b && (b.querySelector(":scope > b") || b.lastElementChild);
    if (!t) return;
    const v = [t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1 ? b.dataset.name : "", b.dataset.say].filter(Boolean).join(": ");
    if (v) b.dataset.tip = v;
    else delete b.dataset.tip;
  },
  true,
);
/* R2b. Bots are put in order by dragging them, in the list or as faces: the bot follows the hand, the others make room
   where it will land, and nothing is redrawn until it lands. Escape puts everything back. Sessions keep their order. */
document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || U.ren) return;
  const el = e.target.closest("#list > .sr[data-bot], #list .faces > [data-bot]");
  if (!el || e.target.closest(".sdots, .sfold, .kids")) return;
  const box = el.parentElement,
    grid = box.matches(".faces"),
    all = $$(grid ? ":scope > [data-bot]" : ":scope > .sr[data-bot]", box),
    at = all.indexOf(el),
    rs = all.map((x) => x.getBoundingClientRect()),
    x0 = e.clientX,
    y0 = e.clientY;
  let to = at,
    on = false,
    dx = 0,
    dy = 0;
  const order = (t) => {
      const l = all.map((_, i) => i);
      l.splice(at, 1);
      l.splice(t, 0, at);
      return l;
    },
    /* Where each one goes for a landing at t, from where it is now. */
    spots = (t) => {
      const l = order(t),
        out = [];
      let y = rs[0].top;
      l.forEach((oi, ni) => {
        out[oi] = grid ? [rs[ni].left - rs[oi].left, rs[ni].top - rs[oi].top] : [0, y - rs[oi].top];
        y += rs[oi].height;
      });
      return out;
    };
  const slide = () => {
    const c = [rs[at].left + rs[at].width / 2 + dx, rs[at].top + rs[at].height / 2 + dy];
    to = grid
      ? rs.map((r, i) => [Math.hypot(r.left + r.width / 2 - c[0], r.top + r.height / 2 - c[1]), i]).sort((a, b) => a[0] - b[0])[0][1]
      : rs.filter((r, i) => i !== at && r.top + r.height / 2 < c[1]).length;
    const s = spots(to);
    el.style.transform = grid ? `translate(${dx}px, ${dy}px)` : `translateY(${dy}px)`;
    all.forEach((x, i) => {
      if (x !== el) x.style.transform = s[i][0] || s[i][1] ? `translate(${s[i][0]}px, ${s[i][1]}px)` : "";
    });
  };
  const move = (m) => {
    const mx = m.clientX - x0,
      my = m.clientY - y0;
    if (!on) {
      if (Math.hypot(mx, my) < 5) return;
      on = true;
      tip(null);
      box.dataset.moving = "";
      el.dataset.held = "";
      document.body.dataset.grabbing = "";
    }
    const top = rs[0].top - rs[at].top,
      bottom = rs.at(-1).bottom - rs[at].bottom;
    dx = grid ? mx : 0;
    dy = grid ? my : Math.max(top, Math.min(bottom, my));
    slide();
  };
  const end = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    removeEventListener("keydown", key, true);
    delete document.body.dataset.grabbing;
  };
  const eat = () =>
    addEventListener(
      "click",
      (c) => {
        c.stopPropagation();
        c.preventDefault();
      },
      { capture: true, once: true },
    );
  const settle = (keep) => {
    const t = keep ? to : at,
      s = spots(t);
    delete el.dataset.held;
    el.dataset.landing = "";
    el.style.transform = s[at][0] || s[at][1] ? `translate(${s[at][0]}px, ${s[at][1]}px)` : "";
    setTimeout(
      () => {
        delete box.dataset.moving;
        delete el.dataset.landing;
        all.forEach((x) => (x.style.transform = ""));
        if (keep && to !== at) {
          const ids = order(to).map((i) => all[i].dataset.k ?? all[i].dataset.open),
            B = bag(U.ws).bots,
            by = new Map(B.map((b) => [b.id, b])),
            slots = B.flatMap((b, i) => (ids.includes(b.id) ? [i] : []));
          slots.forEach((n, j) => (B[n] = by.get(ids[j])));
        }
        draw();
      },
      calm.matches ? 0 : 200,
    );
  };
  const key = (k) => {
    if (k.key !== "Escape" || !on) return;
    k.stopPropagation();
    k.preventDefault();
    end();
    eat();
    settle(false);
  };
  const up = () => {
    end();
    if (!on) return;
    eat();
    settle(true);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  addEventListener("keydown", key, true);
});
