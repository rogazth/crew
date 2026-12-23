// PROTOTYPE, throwaway. Tabs, in the center strip and on the right panel, drawn as the app draws them (chrome/TabBar.tsx):
// each tab is as wide as its name, and keeps one slot at its end for its status or its X, so nothing moves on hover.
// When they don't fit, names shrink evenly; past that the strip pages by whole tabs between two arrows. A worktree's tabs can fold into one chip.
const title = (t) => (t.id ? item(t.id)?.name : t.k === "new" ? "New tab" : t.k === "file" ? bare(t.n) : t.n) ?? "Gone",
  icon = (t) => (t.id && item(t.id) ? mark(item(t.id), 18) : t.k === "new" ? newIcon() : tabIcon(t));
/* One icon for a New tab, in the middle and on the right. */
const newIcon = () => ic("app-window", 15);
function tabIcon(t) {
  return t.k === "file"
    ? doc16(t.n)
    : t.k === "tab"
      ? newIcon()
      : t.k === "files"
        ? folder16()
        : t.k === "sub"
          ? logo(t.by, 14)
          : t.k === "page" && t.u === "history"
            ? ic("history", 16)
            : t.k === "page" && t.loading
              ? spin
              : thing(t.k === "page" ? "web" : "shell");
}
/* A file keeps its extension: the stem gives way first. */
function tabName(t) {
  const n = title(t),
    m = t.k === "file" && /^(.+?)(\.[^.\s]{1,6})$/.exec(n);
  return m ? `<b class="cut"><span>${esc(m[1])}</span><span>${esc(m[2])}</span></b>` : `<b>${esc(n)}</b>`;
}
/* The worktree a chat runs in, or none. Chats are on the workspace's main folder unless they say otherwise. */
const TREES = { "s:Fix the checkout test": "payments", "s:Payments migration": "payments", "s:Rewrite the FAQ": "faq-rewrite" },
  treeOf = (t) => (t && !t.pin && t.id && TREES[t.id]) || null;
function tab(t, i, s, a, close) {
  const act = i === s.at,
    x = t.id && item(t.id),
    busy = t.k === "file" && U.touch?.file === t.n && item(U.touch.by),
    end = busy
      ? face({ ...busy, what: "work" }, 16)
      : x && !(x.kind === "bot" && x.what === "work") && !(act && x.what !== "work")
        ? sign(x.what)
        : "",
    shuts = !t.pin && !lone(s),
    tree = treeOf(t);
  return `<div class="tab" data-k="${t.key}" draggable="${!t.pin}" data-i="${i}" ${act ? "data-on" : ""} ${t.pin ? "data-pin" : ""} ${t.look ? "data-look" : ""} ${end ? "data-end-on" : ""} ${shuts ? "data-x" : ""} ${tree ? "data-tree" : ""} title="${esc(title(t))}"><button role="tab" aria-selected="${act}" tabindex="${act ? 0 : -1}" ${a}="${i}" aria-label="${esc(title(t))}"><span class="lead">${icon(t)}</span>${t.pin ? "" : tabName(t)}${tree ? `<span class="tag">${ic("git-branch", 11)}<span>${esc(tree)}</span></span>` : ""}</button>${end ? `<span class="end">${end}</span>` : ""}${shuts ? `<button class="x" ${close}="${i}" aria-label="Close ${esc(title(t))}" tabindex="-1">${ic("x", 13)}</button>` : ""}</div>`;
}
/* The loudest of a folded worktree's chats: one waiting for you, then one that failed, then one with news. */
function loudest(l) {
  const w = l
    .map((t) => t.id && item(t.id)?.what)
    .filter((w) => w in rank)
    .sort((a, b) => rank[a] - rank[b])[0];
  return w ? sign(w) : "";
}
const pack = (p, l) =>
  `<button type="button" class="pack" data-k="g:${esc(p)}" data-act="unfold" data-tree="${esc(p)}" aria-expanded="false" aria-label="${esc(p)}, collapsed" title="Expand ${esc(p)}">${ic("git-branch", 14)}<b>${esc(p)}</b>${loudest(l)}</button>`;
/* An arrow at each edge, for when the strip runs past them. */
const ends = () =>
  `<button type="button" class="more" data-act="slide" data-to="-1" aria-label="Scroll tabs left" tabindex="-1">${ic("chevron-right", 14)}</button><button type="button" class="more" data-act="slide" data-to="1" aria-label="Scroll tabs right" tabindex="-1">${ic("chevron-right", 14)}</button>`;
/* The right panel's own tabs */
function ptabs(s, of) {
  put(
    $("#ptabs"),
    `<div class="run"><div class="tabs" role="tablist">${s.l.map((t, i) => tab(t, i, s, "data-t", "data-shut")).join("")}</div>${ends()}</div>${btn("tool", "plus", "New tab")}`,
    of,
  );
}
/* What other places put in the strip. STRIPS[key] = () => markup when it is theirs to fill, "" when not. The first that answers wins over the tabs. */
const STRIPS = {};
function strip() {
  for (const [k, f] of Object.entries(STRIPS)) {
    const h = f();
    if (h) return put($("#strip"), h, k);
  }
  if (!inChats()) return put($("#strip"), "", "none");
  const s = T(),
    pins = s.l.filter((t) => t.pin).length;
  /* The strip never hides the tab you are on: bringing one up from anywhere unfolds its worktree. */
  if (s.folded?.includes(treeOf(cur()))) s.folded = s.folded.filter((p) => p !== treeOf(cur()));
  const done = new Set(),
    h = s.l
      .map((t, i) => {
        const p = treeOf(t);
        let out = "";
        if (p && s.folded?.includes(p)) {
          if (!done.has(p)) out = pack(p, s.l.filter((x) => treeOf(x) === p));
          done.add(p);
        } else out = tab(t, i, s, "data-tab", "data-end");
        return out;
      }),
    /* Pinned tabs stay put at the start while the rest scroll. */
    pinned = h.slice(0, pins).join(""),
    rest = h.slice(pins).join("");
  put(
    $("#strip"),
    `<div class="lane" role="tablist">${pins ? `<div class="pins">${pinned}</div>${rest ? '<i class="wall"></i>' : ""}` : ""}<div class="run"><div class="tabs" data-tabs>${rest}</div>${ends()}</div></div>${btn("tab", "plus", "New tab")}`,
    U.ws,
  );
}
/* Laying out a strip. Each tab is measured at its whole name and at its shortest (eight letters and the extension);
   the room is shared out so names shrink evenly, the longest first, and never below the shortest. The right panel's strip
   first gives the open tab its whole name, then names the others in order while they fit, and shows the rest as icons.
   What still doesn't fit is paged, by whole tabs, between two arrows: a tab is shown entire or not at all, and the run is
   filled from edge to edge. The page moves to the open tab only when you go to another. */
const ARROW = 24,
  CAP = { strip: 320, ptabs: 240 };
function follow() {}
function edges() {}
/* The tabs' widths at their whole name, at their shortest, and as an icon: from a copy laid out out of sight. */
function measure(h, box, l, chars = 8) {
  const c = box.cloneNode(true);
  c.querySelectorAll("[data-full]").forEach((n) => (n.textContent = n.dataset.full));
  c.querySelectorAll(".bye").forEach((t) => t.remove());
  for (const t of c.children) for (const a of ["data-in", "data-off", "data-icon", "style"]) t.removeAttribute(a);
  c.querySelectorAll("[data-in]").forEach((t) => t.removeAttribute("data-in"));
  c.removeAttribute("data-more");
  c.style.cssText = "position:absolute;left:0;top:0;width:max-content;visibility:hidden;overflow:visible";
  c.dataset.measure = "";
  h.append(c);
  const k = [...c.children],
    /* Rounded up: a fraction of a pixel short would cut a name that fits. */
    wide = (e) => Math.ceil(e.getBoundingClientRect().width),
    nat = k.map(wide);
  for (const e of k) {
    const b = e.querySelector("b");
    if (!b) continue;
    const n = b.classList.contains("cut") ? b.firstChild : b,
      t = n.textContent;
    if (t.length > chars + 1) n.textContent = t.slice(0, chars).trimEnd() + "…";
    /* At its shortest a worktree's tag is its icon alone (tabs.css hides its name once the tab's is cut). */
    e.querySelector(".tag > span")?.remove();
  }
  const min = k.map((e, i) => Math.min(nat[i], wide(e)));
  c.remove();
  return l.map((e, i) => ({ e, nat: nat[i], min: min[i] }));
}
/* The room a strip's run of tabs has: the strip's width less everything beside the run, and the run's own edges. */
function roomOf(h, box) {
  const cs = getComputedStyle(h),
    out = (x) => {
      const c = getComputedStyle(x);
      return x.offsetWidth + parseFloat(c.marginLeft) + parseFloat(c.marginRight);
    };
  let w = h.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
    el = box.parentElement;
  while (el !== h) {
    const p = el.parentElement,
      sib = [...p.children].filter((x) => x !== el && x.offsetParent && getComputedStyle(x).position !== "absolute");
    w -= sib.reduce((a, x) => a + out(x), 0) + (parseFloat(getComputedStyle(p).columnGap) || 0) * sib.length;
    el = p;
  }
  const bs = getComputedStyle(box);
  /* Its padding at rest (3px a side, tabs.css): the arrows' room is kept by tabPage(), not read here. */
  return w - parseFloat(bs.marginLeft) - parseFloat(bs.marginRight) - 6;
}
/* Widths between each tab's shortest and its whole name, sharing the room evenly: the longest give way first. */
function share(l, room) {
  const f = (L) => l.reduce((a, x) => a + Math.max(x.lo, Math.min(x.hi, L)), 0),
    top = Math.max(0, ...l.map((x) => x.hi));
  if (f(top) <= room) return l.map((x) => x.hi);
  let a = 0,
    b = top;
  for (let i = 0; i < 30; i++) {
    const m = (a + b) / 2;
    f(m) <= room ? (a = m) : (b = m);
  }
  return l.map((x) => Math.floor(Math.max(x.lo, Math.min(x.hi, a))));
}
const sum = (l, a, b, w) => {
  let t = 0;
  for (let i = a; i <= b; i++) t += w(l[i]) + (i > a ? 2 : 0);
  return t;
};
/* The page of tabs shown: from a first one forward as far as they fit at their shortest, holding the open one,
   and filled backward when the end is reached. */
function tabPage(l, room, from, act, w, end) {
  const n = l.length,
    fits = (a, b) => sum(l, a, b, w) <= room - (a > 0 ? ARROW : 0) - (b < n - 1 ? ARROW : 0),
    fwd = (a) => {
      let e = a;
      for (let j = a; j < n; j++) if (fits(a, j)) e = j;
      return e;
    },
    back = (b) => {
      let a = b;
      for (let j = b; j >= 0; j--) if (fits(j, b)) a = j;
      return a;
    };
  let s = Math.max(0, Math.min(from, n - 1)),
    e = fwd(s);
  if (end != null) {
    s = back(Math.min(end, n - 1));
    e = fwd(s);
  } else if (act >= 0 && act > e) {
    e = act;
    s = back(act);
    e = fwd(s);
  } else if (act >= 0 && act < s) {
    s = act;
    e = fwd(s);
  }
  if (e === n - 1) s = back(e);
  return [s, e];
}
function lay(h) {
  const box = h && $(".tabs", h);
  if (!box) return;
  const panel = h.id === "ptabs",
    cap = CAP[h.id],
    l = [...box.children].filter((e) => !e.classList.contains("bye")),
    room = roomOf(h, box),
    m = measure(h, box, l, panel ? 6 : 8),
    act = m.findIndex((x) => x.e.matches("[data-on]"));
  for (const x of m) {
    x.whole = x.nat;
    x.nat = Math.min(x.nat, cap);
    /* A cut name in the panel keeps 6 letters and is never under ~72px; a file keeps its extension (measure()). */
    x.min = Math.min(panel ? Math.max(72, x.min) : x.min, x.nat);
    x.icon = panel && x.e.matches(".tab") ? 32 : x.min;
  }
  const gaps = (k) => Math.max(0, k - 1) * 2,
    all = (w) => m.reduce((a, x) => a + w(x), 0) + gaps(m.length);
  let named = m.map(() => true),
    s = 0,
    e = m.length - 1,
    widths;
  if (all((x) => x.nat) <= room) widths = m.map((x) => x.nat);
  else if (!panel && all((x) => x.min) <= room) widths = share(m.map((x) => ({ lo: x.min, hi: x.nat })), room - gaps(m.length));
  else if (panel && all((x) => x.icon) <= room) {
    /* Every tab as wide as what it holds. Left to right, whichever is open, a name for each tab whole while it fits,
       or cut into what is left (never under its shortest). The rest are icons, the open one too: selecting never moves a tab. */
    named = m.map(() => false);
    widths = m.map((x) => x.icon);
    for (let i = 0; i < m.length; i++) {
      const x = m[i],
        free = room - widths.reduce((a, w) => a + w, 0) - gaps(m.length);
      if (!x.e.matches(".tab")) continue;
      if (x.nat - x.icon <= free) widths[i] = x.nat;
      else if (x.min - x.icon <= free) widths[i] = Math.floor(x.icon + free);
      else continue;
      named[i] = true;
    }
  } else {
    /* Paged: icons for all the panel's tabs, the shortest names in the middle. */
    if (panel) named = m.map(() => false);
    const w0 = (x) => (named[m.indexOf(x)] ? x.min : x.icon),
      key = act >= 0 ? m[act].e.dataset.k : null;
    [s, e] = tabPage(m, room, h._from ?? 0, key !== h._on ? act : -1, w0, h._end);
    h._from = s;
    h._end = null;
    const vis = m.slice(s, e + 1),
      r = room - (s > 0 ? ARROW : 0) - (e < m.length - 1 ? ARROW : 0) - gaps(vis.length),
      w = share(vis.map((x) => (named[m.indexOf(x)] ? { lo: x.min, hi: x.nat } : { lo: x.icon, hi: x.icon })), r);
    widths = m.map((x, i) => (i >= s && i <= e ? w[i - s] : 0));
  }
  h._on = act >= 0 ? m[act].e.dataset.k : null;
  h._end = null;
  box.scrollLeft = 0;
  if (!(s > 0 || e < m.length - 1)) h._from = 0;
  m.forEach((x, i) => {
    const off = i < s || i > e,
      icon = panel && !named[i],
      cut = icon ? "icon" : x.e.matches(".tab:not([data-pin])") && widths[i] < x.nat - 0.5 ? "name" : "";
    x.e.style.width = off ? "" : widths[i] + "px";
    x.e.toggleAttribute("data-off", off);
    x.e.toggleAttribute("data-icon", icon);
    if ((x.e.dataset.cut ?? "") !== cut) cut ? (x.e.dataset.cut = cut) : x.e.removeAttribute("data-cut");
  });
  /* A name that can't keep 6 letters is never shown cut that far: in the panel that tab is an icon instead. */
  m.forEach((x, i) => {
    if (i < s || i > e || (panel && !named[i]) || clip(x.e, widths[i] >= x.whole) || !panel) return;
    x.e.style.width = x.icon + "px";
    x.e.toggleAttribute("data-icon", true);
    x.e.dataset.cut = "icon";
  });
  const more = s > 0 && e < m.length - 1 ? "both" : s > 0 ? "left" : e < m.length - 1 ? "right" : "";
  box.dataset.more = more;
  box.parentElement.dataset.more = more;
  box._page = [s, e];
}
/* A cut name ends in "…" right after its last letter, never after a space: the name is cut here, the whole one kept in data-full.
   A tab still coming in is not at its width yet: it keeps its whole name until it is (see "born" below).
   With room for all of it (roomy) it is never cut. False when fewer than 6 letters fit. */
const born = (t) => t.getAnimations?.().some((a) => a.animationName === "born" && a.playState !== "finished");
function clip(t, roomy) {
  const b = t.matches(".tab") && t.querySelector("b");
  if (!b) return true;
  const n = b.classList.contains("cut") ? b.firstElementChild : b,
    full = n.dataset.full ?? n.textContent,
    over = () => n.scrollWidth > n.clientWidth;
  n.textContent = full;
  delete n.dataset.full;
  if (roomy || born(t) || !over()) return true;
  let a = 0,
    z = full.length;
  while (a < z) {
    const k = Math.ceil((a + z) / 2);
    n.textContent = full.slice(0, k).trimEnd() + "…";
    over() ? (z = k - 1) : (a = k);
  }
  /* Fewer than 6 letters can't be read: not cut that far (in the panel the tab is an icon instead). */
  if (full.slice(0, a).trimEnd().length < Math.min(6, full.length)) {
    n.textContent = full;
    return false;
  }
  n.textContent = full.slice(0, a).trimEnd() + "…";
  n.dataset.full = full;
  return true;
}
/* Once a new tab has grown to its width, its strip is laid out again, so its name is cut at the width it ends at. */
document.addEventListener("animationend", (ev) => {
  const h = ev.animationName === "born" && ev.target.closest?.("#strip, #ptabs");
  if (h) lay(h);
});
/* Called by the shell after each draw, and whenever a strip changes size. */
function fits() {
  for (const q of ["#strip", "#ptabs"]) lay($(q));
}
if (window.ResizeObserver) {
  let fw;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(fw);
    fw = requestAnimationFrame(fits);
  });
  ro.observe($("#ptabs"));
  ro.observe($("#strip"));
}
/* Measured again once the font is in: names measured in the one before it have other widths. */
document.fonts?.ready.then(fits);
/* The wheel pages a strip one tab at a time. */
let wheelAt = 0;
document.addEventListener(
  "wheel",
  (e) => {
    const box = e.target.closest?.(":is(#strip, #ptabs) .tabs");
    if (!box || !box.dataset.more || e.deltaX) return;
    e.preventDefault();
    if (performance.now() - wheelAt < 90) return;
    wheelAt = performance.now();
    turn(box, e.deltaY > 0 ? 1 : -1, true);
  },
  { passive: false },
);
/* A page on: the first tab hidden on the right becomes the first you see; back: the last hidden on the left the last. */
function turn(box, to, one) {
  const h = box.closest("#strip, #ptabs"),
    [s, e] = box._page ?? [0, 0];
  if (one) h._from = Math.max(0, s + to);
  else if (to > 0) h._from = e + 1;
  else h._end = s - 1;
  lay(h);
}
/* Closed tabs, newest last, to bring back from the menu or with Cmd+Shift+T. */
const GONE = [];
const dropTab = drop;
/* Every way a tab closes goes through drop() (app/state.js), so it is wrapped here to remember what closed. */
drop = function (s, i, empty) {
  const t = s.l[i];
  if (t && !lone(s) && !["new", "tab"].includes(t.k)) GONE.push({ s, t: { ...t, look: false }, i });
  dropTab(s, i, empty);
};
const canReopen = (s) => GONE.some((g) => g.s === s && (!g.t.id || item(g.t.id)));
function reopen(s) {
  for (let k = GONE.length - 1; k >= 0; k--) {
    if (GONE[k].s !== s) continue;
    const [{ t, i }] = GONE.splice(k, 1);
    if (t.id && !item(t.id)) continue;
    const have = s.l.findIndex((x) => x.key === t.key);
    if (have >= 0) s.at = have;
    else if (s.l.length === 1 && ["new", "tab"].includes(s.l[0].k)) {
      s.l[0] = t;
      s.at = 0;
    } else {
      const pins = s.l.filter((x) => x.pin).length;
      s.l.splice(t.pin ? Math.min(i, pins) : Math.max(pins, Math.min(i, s.l.length)), 0, t);
      s.at = s.l.indexOf(t);
    }
    return true;
  }
  return false;
}
/* Close a set of tabs at once, keeping the one shown if it stays. */
function closeAll(s, gone, empty) {
  const k = s.l[s.at];
  [...gone].sort((a, b) => b - a).forEach((i) => drop(s, i, empty));
  const at = s.l.indexOf(k);
  if (at >= 0) s.at = at;
  seen();
}
/* Fold a worktree's tabs into a chip where the tab asked from stood; the one on screen gives way to its nearest neighbour. */
function fold(s, p, at) {
  const of = s.l.filter((t) => treeOf(t) === p);
  if (!of.length || s.folded?.includes(p)) return;
  const k = s.l[s.at],
    anchor = of.includes(s.l[at]) ? s.l[at] : of[0],
    l = s.l.flatMap((t) => (t === anchor ? of : of.includes(t) ? [] : [t]));
  const hid = (t) => [...(s.folded ?? []), p].includes(treeOf(t));
  if (hid(k)) {
    const i = l.indexOf(k),
      near = [...l.slice(0, i).reverse(), ...l.slice(i + 1)].find((t) => !hid(t));
    if (!near) return;
    s.l = l;
    s.at = l.indexOf(near);
  } else {
    s.l = l;
    s.at = l.indexOf(k);
  }
  s.folded = [...(s.folded ?? []), p];
  seen();
}
const placesIn = (s) => [...new Set(s.l.map(treeOf).filter(Boolean))];
const tabmenu = (s, right) => {
  const t = s.l[U.of];
  if (!t) return "";
  const p = treeOf(t),
    others = s.l.some((x, i) => i !== U.of && !x.pin),
    after = s.l.some((x, i) => i > U.of && !x.pin),
    copy =
      t.k === "file"
        ? mi('data-act="copyPath"', "copy", "Copy path")
        : t.k === "page" && t.u
          ? mi('data-act="copyUrl"', "copy", "Copy URL")
          : "",
    pin = right || ["new"].includes(t.k) ? "" : mi('data-act="pin"', t.pin ? "pin-off" : "pin", t.pin ? "Unpin tab" : "Pin tab"),
    trees =
      right || !p
        ? ""
        : mi('data-act="foldTree"', "minimize-2", "Collapse worktree tabs") +
          (placesIn(s).some((x) => x !== p) ? mi('data-act="foldOthers"', "minimize-2", "Collapse other worktrees") : ""),
    close = lone(s)
      ? ""
      : (t.pin ? "" : mi('data-act="end"', "x", "Close tab")) +
        (others ? mi('data-act="others"', "x", "Close other tabs") : "") +
        (after ? mi('data-act="right"', "x", "Close tabs to the right") : ""),
    back = canReopen(s) ? mi('data-act="reopen"', "undo-2", "Reopen closed tab") : "";
  return [copy, pin, trees, close, back].filter(Boolean).join("<hr>");
};
const packmenu = () =>
  mi('data-act="unfold"', "maximize-2", "Expand tabs") + "<hr>" + mi('data-act="shutTree"', "x", "Close worktree tabs");
const theTabs = () => (lastPop === "toolmenu" ? [tools(), tool] : [T(), blank]);
/* A closed tab folds away before it goes. */
function bye(b, f) {
  const t = b.closest(".tab");
  if (!t || calm.matches) {
    f();
    return draw();
  }
  t.style.minWidth = "0";
  t.style.width = t.offsetWidth + "px";
  t.style.flex = "none";
  void t.offsetWidth;
  t.classList.add("bye");
  setTimeout(() => {
    f();
    draw();
  }, 170);
}
document.addEventListener("auxclick", (e) => {
  const t = e.button === 1 && e.target.closest(".tab");
  if (t && !t.hasAttribute("data-pin") && !lone(t.closest("#ptabs") ? tools() : T())) {
    const right = t.closest("#ptabs");
    bye(t, () => {
      drop(right ? tools() : T(), +t.dataset.i, right ? tool : blank);
      seen();
    });
  }
});
document.addEventListener("contextmenu", (e) => {
  const t = e.target.closest(".tab, .pack");
  if (!t) return;
  e.preventDefault();
  shut();
  lastPop = null;
  $("#over").innerHTML = "";
  if (t.matches(".pack")) {
    U.pop = "packmenu";
    U.ofTree = t.dataset.tree;
  } else {
    U.pop = t.closest("#ptabs") ? "toolmenu" : "tabmenu";
    U.of = +t.dataset.i;
  }
  from = t.getBoundingClientRect();
  draw();
});
document.addEventListener("keydown", (e) => {
  /* Cmd+Shift+T brings back the last tab closed, on the side you are on. */
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "t") {
    e.preventDefault();
    const inPanel = e.target.closest?.("#panel") || !inChats(),
      [a, b] = inPanel ? [tools(), T()] : [T(), tools()];
    if (reopen(a) || reopen(b)) {
      if (!inChats() && a === T()) U.place = "chats";
      seen();
      draw();
    }
    return;
  }
  /* The arrows move along a strip, Home and End go to its ends. */
  const b = e.target.closest?.('[role="tab"]');
  if (!b || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  const l = [...b.closest('[role="tablist"]').querySelectorAll('[role="tab"]')],
    i = l.indexOf(b),
    j = e.key === "Home" ? 0 : e.key === "End" ? l.length - 1 : i + (e.key === "ArrowLeft" ? -1 : 1),
    n = l[Math.max(0, Math.min(j, l.length - 1))];
  if (!n || n === b) return;
  e.preventDefault();
  const side = b.closest("#ptabs") ? "#ptabs" : "#strip";
  n.click();
  $(side + ' [role="tab"][aria-selected="true"]')?.focus();
});
let drag = null;
document.addEventListener("dragstart", (e) => {
  const t = e.target.closest?.(".tab");
  if (t) {
    drag = { i: +t.dataset.i, right: !!t.closest("#ptabs") };
    e.dataTransfer.effectAllowed = "move";
  }
});
document.addEventListener("dragend", () => (drag = null));
document.addEventListener("dragover", (e) => {
  const t = drag && e.target.closest?.(drag.right ? "#ptabs .tab" : "#strip .tab");
  if (!t) return;
  e.preventDefault();
  const i = +t.dataset.i,
    s = drag.right ? tools() : T();
  if (i === drag.i || s.l[i].pin) return;
  const k = s.l[s.at],
    [x] = s.l.splice(drag.i, 1);
  s.l.splice(i, 0, x);
  drag.i = i;
  s.at = s.l.indexOf(k);
  draw();
});
const copied = (v, what) =>
  navigator.clipboard?.writeText(v).then(
    () => toast(what + " copied"),
    () => toast("Couldn't copy the " + what.toLowerCase()),
  );
Object.assign(POPS, {
  tabmenu: () => tabmenu(T()),
  toolmenu: () => tabmenu(tools(), true),
  packmenu,
});
Object.assign(ACT, {
  tab() {
    U.page = null;
    U.place = "chats";
    const s = T(),
      i = s.l.findIndex((t) => t.k === "new");
    if (i >= 0) s.at = i;
    else {
      s.l.push(blank());
      s.at = s.l.length - 1;
    }
  },
  tool() {
    const s = tools(),
      i = s.l.findIndex((t) => t.k === "tab");
    U.goto = "";
    if (i >= 0) s.at = i;
    else {
      s.l.push(tool());
      s.at = s.l.length - 1;
    }
    later(0, () => $("[data-goto]")?.focus());
  },
  pin() {
    const s = T(),
      k = cur().key,
      [t] = s.l.splice(U.of, 1);
    t.pin = !t.pin;
    s.l.splice(s.l.filter((x) => x.pin).length, 0, t);
    s.at = s.l.findIndex((x) => x.key === k);
  },
  end() {
    const [s, e] = theTabs();
    drop(s, U.of, e);
    seen();
  },
  others() {
    const [s, e] = theTabs(),
      t = s.l[U.of];
    closeAll(
      s,
      s.l.flatMap((x, i) => (x === t || x.pin ? [] : [i])),
      e,
    );
    s.at = s.l.indexOf(t);
  },
  right() {
    const [s, e] = theTabs(),
      t = s.l[U.of],
      gone = s.l.flatMap((x, i) => (i <= U.of || x.pin ? [] : [i])),
      lost = gone.includes(s.at);
    closeAll(s, gone, e);
    if (lost) s.at = s.l.indexOf(t);
  },
  reopen() {
    const [s] = theTabs();
    reopen(s);
    seen();
  },
  copyPath() {
    const [s] = theTabs();
    copied(pathOf(s.l[U.of].n), "Path");
  },
  copyUrl() {
    const [s] = theTabs();
    copied("https://" + s.l[U.of].u, "URL");
  },
  foldTree() {
    const s = T();
    fold(s, treeOf(s.l[U.of]), U.of);
  },
  foldOthers() {
    const s = T(),
      p = treeOf(s.l[U.of]);
    for (const o of placesIn(s)) if (o !== p) fold(s, o, s.l.findIndex((t) => treeOf(t) === o));
  },
  unfold(q, b) {
    const s = T(),
      p = b?.dataset.tree ?? U.ofTree;
    s.folded = (s.folded ?? []).filter((x) => x !== p);
    const i = s.l.findIndex((t) => treeOf(t) === p);
    if (i >= 0) s.at = i;
    seen();
  },
  shutTree() {
    const s = T(),
      p = U.ofTree;
    s.folded = (s.folded ?? []).filter((x) => x !== p);
    closeAll(
      s,
      s.l.flatMap((t, i) => (treeOf(t) === p ? [i] : [])),
      blank,
    );
  },
  slide(q, b) {
    const box = b?.parentElement.querySelector(".tabs");
    if (box) turn(box, +b.dataset.to);
  },
});
