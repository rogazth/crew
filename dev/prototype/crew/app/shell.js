// PROTOTYPE, throwaway. The window: draw(), the layout, what opens over it (over), and the actions every surface shares.
// Surfaces add their own actions to ACT and their popovers to POPS, from their own files.
const inChats = () => !prefs() && U.place === "chats";
let lastPop, from, scene;
const wide = () => $("#win").clientWidth,
  thin = () => S.narrow || wide() < 760;
const panelOn = () => (prefs() || ["routines", "services"].includes(U.place) ? false : inLib() ? !!U.libOpen : U.panel);
function draw() {
  document.body.dataset.narrow = S.narrow;
  const root = document.documentElement;
  Object.assign(root.dataset, { theme: S.theme, bg: bg(), style: S.style });
  root.style.setProperty("--photo", S.photo ? `url(${S.photo})` : "none");
  root.style.setProperty("--ratio", bg() === "picture" ? (S.ratio ?? 1.6) : 1.6);
  /* Going somewhere else is a cut, not a slide: the frame only moves when you open or close a side. */
  const win = $("#win"),
    W = win.clientWidth,
    tight = W < 1080,
    sideOn = (U.side || prefs()) && !thin(),
    at = [prefs() ? "prefs" : U.place, U.ws, S.v].join();
  if (scene !== at) {
    scene = at;
    root.dataset.still = "yes";
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.still));
  }
  if (sideOn) U.peek = "no";
  const was = [win.dataset.side, win.dataset.panel].join(),
    spot = cols();
  Object.assign(win.dataset, {
    v: S.v,
    prefs: prefs() ? "on" : "off",
    place: prefs() ? "prefs" : U.place,
    side: sideOn ? "on" : "off",
    peek: U.peek,
    panel: tight ? (U.over && panelOn() ? "over" : "off") : panelOn() ? "on" : "off",
    works: prefs() || ["routines", "services"].includes(U.place) ? "no" : "yes",
  });
  /* Set before anything reads a style, so the middle's edges take the side's transition from where they were. */
  if (scene === at && was !== [win.dataset.side, win.dataset.panel].join()) {
    win.dataset.moving = "yes";
    clearTimeout(win._moving);
    win._moving = setTimeout(() => delete win.dataset.moving, 480);
  }
  /* A side out of the window takes no focus and no clicks, so nothing can pull it, or the window, into view. */
  $("#side").inert = win.dataset.side === "off" && win.dataset.peek !== "yes";
  $("#panel").inert = win.dataset.panel === "off";
  /* The column's width is the window's own (shell.css). */
  const cs = getComputedStyle(win),
    room = W - (sideOn ? parseFloat(cs.getPropertyValue("--sw")) : 0) - 420;
  win.style.setProperty(
    "--pw",
    Math.round(tight ? Math.min(420, W - 24) : Math.max(320, Math.min(room, U.wide ? Math.max(600, W * 0.5) : U.pw))) +
      "px",
  );
  const tl = $("#tl"),
    tr = $("#tr");
  put(tl, ic("panel-left"));
  put(tr, ic("panel-right"));
  tl.setAttribute("aria-label", sideOn ? "Hide sidebar" : "Show sidebar");
  const po = win.dataset.panel !== "off";
  tr.setAttribute("aria-label", po ? "Hide the right side" : "Show the right side");
  side();
  strip();
  middle();
  if (win.dataset.works === "yes") panel();
  over();
  edges();
  fits();
  dialog();
  follow();
  const opt = (o, x) =>
      Object.entries(o)
        .map(([k, n]) => `<option value="${k}" ${k === x ? "selected" : ""}>${n}</option>`)
        .join(""),
    set = (l, a, o, v) =>
      `<span class="set" role="radiogroup" aria-label="${l}">${Object.entries(o)
        .map(([k, n]) => `<button role="radio" ${a}="${k}" aria-checked="${v === k}">${n}</button>`)
        .join("")}</span>`;
  put(
    $("#bar"),
    `${set("Layout", "data-layout", NAMES, S.v)}${set("Style", "data-style", STYLES, S.style)}<button data-flip>${S.theme === "dark" ? "Dark" : "Light"}</button><select data-set="state" aria-label="State">${opt(STATES, S.state)}</select><select data-set="bots" aria-label="Bots">${opt({ list: "Bots as a list", faces: "Bots as faces" }, faced() ? "faces" : "list")}</select><button data-narrow>${S.narrow ? "Narrow" : "Wide"}</button>`,
    faced() + S.state,
  );
  const u = new URLSearchParams({
    layout: S.v,
    style: S.style,
    state: S.state,
    theme: S.theme,
  });
  if (S.bg && S.bg !== "picture") u.set("bg", S.bg);
  if (S.bots) u.set("bots", S.bots);
  if (S.narrow) u.set("narrow", "1");
  if (U.page) u.set("page", U.page);
  else if (U.place !== "chats") u.set("place", U.place);
  history.replaceState(0, "", "?" + u);
  bend();
  if (scene === at && was !== [win.dataset.side, win.dataset.panel].join()) settle(spot);
}
/* Opening or closing a side: the middle's edges move on the same curve and time as the side, so the sheet's edge travels with it
   and nothing is cut or left bare (shell.css, under data-moving). A column's content fades out at once when it leaves, and back in
   once the column is nearly there. */
function cols() {
  const w = $("#win").dataset;
  return [w.side + w.peek, w.panel];
}
function settle(a) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const b = cols();
  ["#side", "#panel"].forEach((c, i) => {
    const [x, y] = [a, b].map((m) => /^(on|over|offyes)/.test(m[i]));
    if (x !== y)
      for (const e of $(c).children)
        e.animate(y ? [{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], y ? { duration: 380 } : { duration: 90, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  });
}
function middle() {
  const v = $("#view"),
    low = $("#low"),
    away = prefs()
      ? "prefs:" + U.page
      : U.place !== "chats"
        ? [U.place, U.ws, U.place === "library" ? U.lib : chosen()?.id].join(":")
        : "";
  if (v._k !== undefined && $(".talk", v))
    U.scroll[v._k] = $(".talk", v)._end === false ? $(".talk", v).scrollTop : null;
  $("#main").dataset.low = away || !who() ? "no" : "yes";
  if (away) {
    low.innerHTML = "";
    low._for = null;
    return put(v, prefs() ? settings() : placeView(), away);
  }
  center(v, low);
}
function bend() {
  if (S.style !== "liquid") return;
  const f = LENS.fit,
    r = S.v === "A" || S.v === "C" ? 0 : 12,
    pane = { r, bezel: 24, pull: 64, blur: 1.5 };
  f($("#side"), "l-side", $("#win").dataset.side === "off" ? { ...pane, r: 12 } : pane);
  f($("#panel"), "l-panel", $("#win").dataset.panel === "over" || S.v !== "A" ? { ...pane, r: 12 } : pane);
  f($("#strip"), "l-strip", { r: 0, bezel: 14, pull: 34, blur: 3 });
  const c = $("#low .composer");
  if (c) f(c, "l-low", { r: 18, bezel: 18, pull: 48, blur: 6 });
}
/* over the window */
const POPS = {};
/* Where a popover opens: ABOVE its button (the composer, the usage rings), or from the RIGHT edge of it. */
const ABOVE = {},
  RIGHT = {};
function over() {
  const o = $("#over"),
    h = U.pop ? POPS[U.pop]() : "",
    same = lastPop === U.pop,
    f0 = $(".float:not(.out)", o);
  if (same && f0) {
    /* put() lets go of the cut popAt() gave the list, which would lose its place. */
    const l = $(".scroll", f0),
      y = l?.scrollTop;
    if (put(f0, h)) {
      if (f0._up !== undefined) popAt(f0, f0._up);
      if (l) l.scrollTop = y;
      if (["find", "model"].includes(U.pop)) $("[data-at]", f0)?.scrollIntoView({ block: "nearest" });
      glide(f0);
    }
    return;
  }
  if (f0) {
    f0.classList.add("out");
    setTimeout(() => f0.remove(), 110);
  }
  lastPop = U.pop;
  if (!U.pop || !h) return;
  const f = Object.assign(document.createElement("div"), { className: "float pop" });
  put(f, h);
  f.setAttribute("role", ["find", "model", "usage"].includes(U.pop) ? "dialog" : "menu");
  f.dataset.p = U.pop;
  o.append(f);
  glide(f);
  $("[data-q]", f)?.focus();
  if (U.pop !== "find") popAt(f);
  /* Last: popAt() may have cut the list. */
  $("[aria-checked=true]", f)?.scrollIntoView({ block: "nearest" });
}
/* A popover stays inside the window on every side: it opens on its side when it fits there, else on the side with more room,
   and when neither has room its list scrolls (or, with no list, the whole popover). */
function popAt(f, side) {
  const w = $("#win").getBoundingClientRect(),
    above = from.top - w.top - 14,
    below = w.bottom - from.bottom - 14,
    right = RIGHT[U.pop],
    l = $(".scroll", f);
  if (l && f._cut !== undefined) l.style.maxHeight = f._cut;
  f.style.maxHeight = f.style.overflowY = "";
  let fh = f.offsetHeight;
  const up = side ?? (ABOVE[U.pop] ? fh <= above || above >= below : fh > below && above > below),
    room = up ? above : below;
  f._up = up;
  f._cut = l ? l.style.maxHeight : "";
  if (fh > room) {
    if (l) l.style.maxHeight = Math.max(80, l.offsetHeight - (fh - room)) + "px";
    if ((fh = f.offsetHeight) > room) {
      f.style.maxHeight = room + "px";
      f.style.overflowY = "auto";
      fh = room;
    }
  }
  const fw = f.offsetWidth;
  let x = (right ? from.right - fw : from.left) - w.left;
  if (right && x < 8) x = from.left - w.left;
  f.style.left = Math.max(8, Math.min(x, w.width - fw - 8)) + "px";
  f.style.top = Math.max(8, Math.min(w.height - fh - 8, up ? from.top - w.top - fh - 6 : from.bottom - w.top + 6)) + "px";
  f.style.transformOrigin = `${right ? "calc(100% - 24px)" : "24px"} ${up ? "100%" : "0"}`;
}
/* One light goes from row to row, for the pointer and for the arrows alike. */
function glide(b, e) {
  if (!b?.querySelector || (e && !e.parentElement)) return;
  let l = $(".hl", b);
  if (!l) {
    l = document.createElement("i");
    l.className = "hl";
    (e?.parentElement ?? $(".item", b)?.parentElement ?? b).prepend(l);
  }
  e ??= $("[data-at]", b);
  if (!e) return l.removeAttribute("data-on");
  if (l.parentElement !== e.parentElement) {
    e.parentElement.prepend(l);
    l.removeAttribute("data-on");
  }
  if (!l.dataset.on) {
    l.style.transition = "none";
  }
  l.style.transform = `translateY(${e.offsetTop}px)`;
  l.style.height = e.offsetHeight + "px";
  l.style.left = e.offsetLeft + "px";
  l.style.width = e.offsetWidth + "px";
  if (!l.dataset.on) {
    void l.offsetHeight;
    l.style.transition = "";
    l.dataset.on = "yes";
  }
}
const chooser = Object.assign(document.createElement("input"), {
  type: "file",
  accept: "image/*",
  id: "pic",
  hidden: true,
});
document.body.append(chooser);
const setTheme = (t) => {
  S.auto = t === "auto";
  S.theme = S.auto ? (dark.matches ? "dark" : "light") : t;
};
let tt;
const toast = (t) => {
  const e = $("#toast");
  e.textContent = t;
  e.dataset.on = "yes";
  clearTimeout(tt);
  tt = setTimeout(() => (e.dataset.on = "no"), 1800);
};
const shut = () => {
  U.pop = null;
  U.q = "";
  U.at = 0;
  U.menu = null;
  U.keys = false;
};
let pk;
const unpeek = () => {
  if (U.peek !== "yes") return;
  U.peek = "was";
  clearTimeout(pk);
  pk = setTimeout(() => {
    if (U.peek === "was") {
      U.peek = "no";
      draw();
    }
  }, 300);
};
function goPlace(k) {
  U.page = null;
  U.place = k;
  if (k !== "library") U.sel[k + U.ws] = null;
}
const ACT = {
  side() {
    if (thin()) {
      U.over = false;
      U.peek === "yes" ? unpeek() : (U.peek = "yes");
    } else {
      U.side = !U.side;
      U.peek = "no";
    }
  },
  panel() {
    if (inLib()) U.libOpen = wide() < 1080 ? true : !U.libOpen;
    if (wide() < 1080) {
      U.over = !U.over;
      unpeek();
    } else if (!inLib()) U.panel = !U.panel;
    hint(null);
  },
  /* Crew restarts: the window goes blank for a moment and comes back without the update */
  restart() {
    const w = $("#win");
    w.style.transition = "opacity 120ms";
    w.style.opacity = "0";
    setTimeout(() => {
      U.update = false;
      draw();
      w.style.opacity = "";
      setTimeout(() => (w.style.transition = ""), 160);
    }, 600);
  },
};
