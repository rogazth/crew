// PROTOTYPE, throwaway. Every click, key and pointer that is not one surface's own.
document.addEventListener("click", (e) => {
  if (e.target.matches("#dialog .veil")) {
    ACT.shutDialog();
    shut();
    return draw();
  }
  const b = e.target.closest("button"),
    d = b?.dataset ?? {},
    inSide = e.target.closest("#side");
  if (e.target.closest("#bar")) {
    if (d.layout) {
      S.v = d.layout;
      shut();
    } else if (d.style) {
      S.style = d.style;
      if (S.bg !== "picture") S.bg = null;
      shut();
    } else if ("flip" in d) {
      S.auto = false;
      S.theme = S.theme === "dark" ? "light" : "dark";
    } else if ("narrow" in d) {
      S.narrow = !S.narrow;
      shut();
      U.peek = "no";
      U.over = false;
    } else return;
    return draw();
  }
  const c = e.target.closest("#body [data-c]");
  if (c) {
    U.cell = c.dataset.c;
    shut();
    draw();
    return $(`[data-c="${U.cell}"]`)?.focus();
  }
  const todo = e.target.closest("[data-todo]");
  if (todo && todo.closest("[contenteditable]") && e.clientX < todo.getBoundingClientRect().left + 24) {
    const f = FILES[todo.closest("[data-of]").dataset.of],
      x = f.blocks.find((q) => q.id === todo.dataset.b);
    x.done = !x.done;
    return draw();
  }
  if (!b) {
    if (e.target.id === "pic") return;
    if ((U.pop && !e.target.closest("#over .float")) || (U.menu && !e.target.closest(".writer"))) {
      shut();
      return draw();
    }
    if (e.target.closest("#dialog")) return;
    if ((U.peek === "yes" && !inSide) || (U.over && e.target.closest("#main"))) {
      unpeek();
      U.over = false;
      draw();
    }
    if (e.target.closest(".write") && !e.target.closest("textarea")) $(".composer textarea").focus();
    return;
  }
  if (b.form && b.type === "submit" && !b.dataset.act) return;
  if (b.id === "tl") {
    ACT.side();
    return draw();
  }
  if (b.id === "tr") {
    ACT.panel();
    return draw();
  }
  if (b.id === "ask") {
    attach(b._q);
    U.place = "chats";
    b.dataset.on = "no";
    getSelection().removeAllRanges();
    draw();
    return $(".composer textarea")?.focus();
  }
  if (d.pop) {
    const same = U.pop === d.pop;
    shut();
    if (!same) {
      U.pop = d.pop;
      if (d.of) U.of = d.of;
      from = b.getBoundingClientRect();
    }
    return draw();
  }
  if ("plus" in d) {
    const o = U.menu?.k === "+";
    shut();
    if (!o) U.menu = { k: "+", q: "", at: 0 };
    draw();
    return $(".composer textarea").focus();
  }
  if (d.add || d.atName || d.atFile || d.skill) {
    added(d);
    return draw();
  }
  if (d.unatt) {
    U.atts[box()].splice(+d.unatt, 1);
    return draw();
  }
  if (d.fold) {
    const m = who().msgs[+d.fold];
    m.open = !m.open;
    return draw();
  }
  if (d.dir) {
    U.shutf[d.dir] = U.shutf[d.dir] ? 0 : 1;
    return draw();
  }
  if (d.pick) return book(+d.pick, b);
  if (d.undo) {
    hint(null);
    put_back(d.of, d.undo);
    return draw();
  }
  if (d.model) {
    const c = choice(),
      x = who();
    c.m = d.model;
    c.by = d.by;
    if (x && x.kind !== "bot") x.by = d.by;
    return draw();
  }
  if (d.sw) {
    setVal(d.sw, !val(d.sw));
    return draw();
  }
  if (d.set && b.tagName === "BUTTON") {
    setVal(d.set, d.v);
    if (U.pop) shut();
    return draw();
  }
  if (d.wp) {
    U.page = "ws-" + d.wp;
    U.sure = false;
    return draw();
  }
  if (d.bgs) {
    if (d.bgs === "picture" && (!S.photo || S.bg === "picture")) return chooser.click();
    S.bg = d.bgs;
    return draw();
  }
  if (d.access || d.machine) {
    for (const k of ["access", "machine"]) if (d[k]) U[k] = d[k];
    shut();
    return draw();
  }
  if (d.app) {
    U.apps[d.app] = !U.apps[d.app];
    return draw();
  }
  const s = T(),
    t = tools();
  if (d.end)
    return bye(b, () => {
      drop(s, +d.end, blank);
      seen();
    });
  if (d.shut) return bye(b, () => drop(t, +d.shut, tool));
  const q = U.q.trim();
  if (d.act !== "side" || !U.pop) shut();
  let moved = true;
  if (d.ws) {
    go(d.ws);
    if (prefs()) U.page = null;
  } else if (d.place) {
    goPlace(d.place);
  } else if (d.sel) U.sel[U.place + U.ws] = d.sel;
  else if ("lib" in d) {
    goPlace("library");
    U.lib = d.lib;
  } else if (d.run) {
    const [k, i] = d.run.split(":"),
      x = who(),
      n = U.runs[x.id][k][+i];
    open(k === "procs" ? shell(n, 1) : { k: "sub", n: n.name, by: n.by, of: x.id, key: "sub:" + n.name });
  } else if (d.page) {
    U.page = d.page;
    moved = false;
    if (thin()) unpeek();
  } else if (d.open) show(it(d.open));
  else if (d.tab) {
    s.at = +d.tab;
    seen();
  } else if (d.t) t.at = +d.t;
  else if (d.tool) open({ page: () => page("New page", ""), terminal: shell, files }[d.tool]());
  else if ("go" in d) goTo(U.goto);
  else if (d.file) open(file(d.file), { look: !b.closest(".m") && !inLib() });
  else if (d.answer) {
    const x = who(),
      l = msgs(x);
    x.msgs = l.filter((m) => m.ask === undefined);
    say_(
      x,
      { me: d.answer },
      { t: d.answer === "Not yet" ? "All right, it waits." : "Thanks. I will take it from here." },
    );
    x.what = "";
    x.line = "Everything is ready";
    later(0, toEnd);
  } else if (d.act) {
    ACT[d.act]?.(q, b);
    moved = !["allBots", "allSessions", "sideFold", "side", "restart", "settings", "find", "back"].includes(d.act);
  }
  if (moved && inSide && !d.ws) unpeek();
  draw();
});
document.addEventListener("dblclick", (e) => {
  const t = e.target.closest("#ptabs .tab");
  if (t) {
    delete tools().l[+t.dataset.i].look;
    draw();
  }
  if (e.target.closest("#grip")) {
    U.pw = 400;
    U.wide = false;
    draw();
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "pic") {
    const f = e.target.files[0];
    if (f) {
      S.photo = URL.createObjectURL(f);
      S.bg = "picture";
      const im = new Image();
      im.onload = () => {
        S.ratio = im.width / im.height;
        draw();
      };
      im.src = S.photo;
      draw();
    }
    return;
  }
  const k = e.target.dataset?.set;
  if (!k) return;
  S[k] = e.target.value;
  if (k === "state") {
    load();
    $("#body")._k = $("#view")._k = null;
  }
  draw();
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.matches("[data-q]")) {
    U.q = t.value;
    U.at = 0;
    draw();
  } else if (t.matches(".composer textarea")) {
    typed(t);
    bend();
  } else if (t.matches("[data-goto]")) {
    U.goto = t.value;
    draw();
  } else if (t.dataset.box) {
    setVal(t.dataset.box, t.type === "range" ? +t.value : t.value);
    if (t.type === "range") t.style.setProperty("--v", t.value + "%");
    draw();
  } else if (t.matches(".doc")) wrote(t);
});
document.addEventListener(
  "scroll",
  (e) => {
    if (e.target.matches?.(".tabs")) edges();
    if (e.target.closest?.("#body")) {
      hint(null);
      $("#ask").dataset.on = "no";
    }
  },
  true,
);
document.addEventListener(
  "wheel",
  (e) => {
    const m = e.target.closest?.(".tabs");
    if (m && !e.deltaX && m.scrollWidth > m.clientWidth) {
      m.scrollLeft += e.deltaY;
      e.preventDefault();
    }
    if (e.target.closest?.(".picpage") && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      U.zoom = Math.max(0.5, Math.min(3, (U.zoom ?? 1) - e.deltaY * 0.004));
      draw();
    }
  },
  { passive: false },
);
document.addEventListener("submit", (e) => {
  e.preventDefault();
  send();
});
document.addEventListener("focusout", (e) => {
  const k = e.target.dataset?.box;
  if (k?.startsWith("rule.") && !e.target.value.trim()) {
    home().rules.splice(+k.slice(5), 1);
    setTimeout(draw, 0);
  }
  if (k === "w.name" && !e.target.value.trim()) {
    space().name = "Workspace";
    setTimeout(draw, 0);
  }
});
document.addEventListener("selectionchange", () => {
  if (!getSelection().toString()) $("#ask").dataset.on = "no";
});
document.addEventListener("mouseup", (e) => {
  if (!e.target.closest("#ask")) setTimeout(askAbout, 0);
});
document.addEventListener("keyup", (e) => {
  if (e.shiftKey && e.key.startsWith("Arrow")) askAbout();
});
/* Dragging the edge of the right panel makes it wider or narrower. */
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest("#grip")) {
    const x = e.clientX,
      w = parseFloat($("#win").style.getPropertyValue("--pw"));
    document.documentElement.dataset.drag = "yes";
    const move = (m) => {
        U.wide = false;
        U.pw = Math.max(320, Math.round(w + x - m.clientX));
        draw();
      },
      up = () => {
        delete document.documentElement.dataset.drag;
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        U.pw = parseFloat($("#win").style.getPropertyValue("--pw"));
        bend();
      };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    e.preventDefault();
  }
});
/* The keys light a menu's item as the pointer does: the one grey light goes to the item that takes the focus, never a ring. */
document.addEventListener("focusin", (e) => {
  const i = e.target.closest?.(".item"),
    b = i?.closest(".float,.sheet");
  if (!b) return;
  const at = $("[data-at]", b);
  if (at && at !== i) {
    at.removeAttribute("data-at");
    i.setAttribute("data-at", "");
    const n = $$(".item", b).indexOf(i);
    if (b.matches(".sheet")) U.menu.at = n;
    else U.at = n;
  }
  glide(b, i);
});
document.addEventListener("mouseover", (e) => {
  const i = e.target.closest?.(".item"),
    b = i?.closest(".float,.sheet");
  if (b) {
    const at = $("[data-at]", b);
    if (at && at !== i) {
      at.removeAttribute("data-at");
      i.setAttribute("data-at", "");
      const n = $$(".item", b).indexOf(i);
      if (b.matches(".sheet")) U.menu.at = n;
      else U.at = n;
    }
    glide(b, i);
    /* The keys go on from where the pointer is: a menu that has the focus gives it to the item under the pointer. */
    const f = document.activeElement;
    if (f !== i && f?.matches?.(".item") && b.contains(f)) i.focus({ preventScroll: true });
  }
  const c = e.target.closest?.(".sheetpage [data-ch]");
  if (c && !U.touch) {
    if ($("#hint")._for !== c) hint(c);
  } else if (!e.target.closest?.("#hint") && $("#hint").dataset.on === "yes") {
    clearTimeout(ht);
    ht = setTimeout(() => hint(null), 160);
  } else if (e.target.closest?.("#hint")) clearTimeout(ht);
});
document.addEventListener("mouseout", (e) => {
  const b = e.target.closest?.(".float,.sheet");
  if (b && !b.contains(e.relatedTarget)) glide(b);
});
document.addEventListener("keydown", (e) => {
  const cmd = e.metaKey || e.ctrlKey,
    k = e.key.toLowerCase(),
    t = e.target;
  tip(null);
  if (t.matches?.("[data-newrule]") && k === "enter" && t.value.trim()) {
    home().rules.push(t.value.trim());
    t.value = "";
    return draw();
  }
  if (t.matches?.("input[data-box]") && k === "enter") return t.blur();
  if (dlg()) {
    if (k === "escape") {
      U.pop ? shut() : ACT.shutDialog();
      draw();
    }
    /* The model picker keeps its keys over a dialog. */
    if (U.pop !== "model" || !["arrowdown", "arrowup", "enter"].includes(k)) return;
  }
  if (cmd && k === ",") {
    e.preventDefault();
    shut();
    ACT.settings();
    return draw();
  }
  if (cmd && ["k", "b", "j"].includes(k)) {
    e.preventDefault();
    if (k === "k") U.pop === "find" ? shut() : (shut(), ACT.find());
    else k === "b" ? ACT.side() : ACT.panel();
    return draw();
  }
  if (U.pop === "spaces" && /^arrow(up|down)$/.test(k)) {
    e.preventDefault();
    const l = $$("#over .ws, #over .float > .item"),
      i = l.indexOf(t.closest?.("button")),
      dir = k === "arrowdown" ? 1 : -1;
    if (e.altKey && t.dataset?.ws) {
      const a = D.spaces.findIndex((w) => w.id === t.dataset.ws),
        z = Math.max(0, Math.min(D.spaces.length - 1, a + dir)),
        [w] = D.spaces.splice(a, 1);
      D.spaces.splice(z, 0, w);
      draw();
      return $(`#over [data-ws="${CSS.escape(w.id)}"]`)?.focus();
    }
    return l[(i + dir + l.length) % l.length].focus();
  }
  if (t.matches?.(".dial") && /^arrow/.test(k)) {
    e.preventDefault();
    return effort(choice().e + (k === "arrowright" || k === "arrowup" ? 1 : -1));
  }
  if (U.menu && t.matches?.(".composer textarea")) {
    const n = sheet().length;
    if (n && (k === "arrowdown" || k === "arrowup")) {
      e.preventDefault();
      U.menu.at = (U.menu.at + (k === "arrowdown" ? 1 : -1) + n) % n;
      return draw();
    }
    if (n && (k === "enter" || k === "tab")) {
      e.preventDefault();
      return $(".sheet [data-at]")?.click();
    }
    if (k === "escape") {
      U.menu = null;
      return draw();
    }
    if (U.menu.k === "+" && k.length === 1 && !cmd) U.menu = null;
  }
  if (k === "escape" && prefs() && !U.pop) {
    ACT.back();
    return draw();
  }
  if (k === "escape" && (U.pop || U.peek === "yes" || U.over)) {
    shut();
    unpeek();
    U.over = false;
    return draw();
  }
  if (["find", "model"].includes(U.pop) && t.matches?.("[data-q]") && ["arrowdown", "arrowup", "enter"].includes(k)) {
    e.preventDefault();
    if (k === "enter") return ($("#over [data-at]") ?? (U.pop === "model" ? null : $("#over .item")))?.click();
    if (U.pop === "model" && !U.keys && !U.q.trim()) {
      U.keys = true;
      U.at =
        Math.max(
          0,
          MODELS.findIndex((m) => m[1] === val(U.of)),
        ) - (k === "arrowdown" ? 0 : 0);
    }
    const n = $$("#over .item").length;
    U.at = (U.at + (k === "arrowdown" ? 1 : -1) + n) % n;
    return draw();
  }
  if (t.matches?.("[data-goto]") && k === "enter") {
    const f = $("#body .res button");
    return f && U.goto.trim() ? f.click() : null;
  }
  if (t.matches?.("[data-url]") && k === "enter") {
    goTo(t.value);
    return draw();
  }
  if (t.matches?.("[data-term]") && k === "enter") {
    ran(tools().l[tools().at], t.value.trim());
    draw();
    t.value = "";
    $("#body .term").scrollTop = 1e6;
    return;
  }
  if (t.dataset?.c && /^arrow|^enter|^tab/.test(k)) {
    e.preventDefault();
    let [y, x] = t.dataset.c.split(",").map(Number);
    if (k === "arrowdown" || k === "enter") y++;
    if (k === "arrowup") y--;
    if (k === "arrowright" || k === "tab") x++;
    if (k === "arrowleft") x--;
    const n = $(`[data-c="${y},${x}"]`);
    if (n) {
      U.cell = n.dataset.c;
      draw();
      $(`[data-c="${U.cell}"]`).focus();
    } else if (k === "enter" || k === "tab") t.blur();
    return;
  }
  if (t.dataset?.c && !t.isContentEditable && !cmd && k.length === 1) {
    t.contentEditable = "true";
    t.textContent = "";
    t.focus();
    getSelection().collapse(t, 0);
  }
  if (t.matches?.(".composer textarea") && k === "enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
});
document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (t.dataset?.c && t.isContentEditable) {
    const [y, x] = t.dataset.c.split(","),
      v = t.textContent.trim().replace(/^\$/, ""),
      n = Number(v.replace(/,/g, ""));
    FILES[ofFile()].rows[y][x] = v !== "" && !isNaN(n) ? n : v;
    t.contentEditable = "false";
    t.removeAttribute("contenteditable");
    $("#body")._h = null;
    setTimeout(draw, 0);
  }
});
$("#edge").addEventListener("mouseenter", () => {
  if (U.peek !== "yes" && !thin()) {
    U.peek = "yes";
    draw();
  }
});
document.addEventListener("mousemove", (e) => {
  if (U?.peek === "yes" && !U.pop && !thin() && e.clientX > 300) {
    unpeek();
    draw();
  }
});
addEventListener("resize", () => {
  if (U.pop && U.pop !== "find") shut();
  draw();
});
document.addEventListener("transitionend", (e) => {
  if (e.target.id === "main" && S.style === "liquid") bend();
  if (e.target.id === "main") {
    edges();
    fits();
  }
});
new ResizeObserver(() => {
  const t = $(".talk");
  if (t && t._end !== false) t.scrollTop = t.scrollHeight;
}).observe($("#view"));
document.addEventListener(
  "scroll",
  (e) => {
    if (e.target.matches?.(".talk"))
      e.target._end = e.target.scrollHeight - e.target.scrollTop - e.target.clientHeight < 24;
  },
  true,
);
