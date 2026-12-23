// PROTOTYPE, throwaway. System states (R2e): no connection, a machine that is off, a provider out of usage, a retired session,
// the first run, notifications, and the update. Other surfaces call these by name, each call a no-op without this file:
// sysRow(host, x) at the end of compose(), sysStart(v, low) at the top of center(), sysOff(name) in POPS.machine,
// sysOffline() in send(), sysTail(x) and sysCard() in the sidebar, sysAbout(), sysVer() and sysFound() in Settings › About.
// For review: ?sys=offline|machine-off|not-here|setup-fail|quota|first|notify|notify-os|update (see the head of index.html).
const SYS_Q = qs.get("sys") ?? "",
  SYS_NEXT = "0.43";
/* The first run is state new: the review link only picks it. */
if (SYS_Q === "first") S.state = "new";
/* Three lucide icons icons.js lacks. KIT? */
Object.assign(ICONS, {
  "wifi-off":
    '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
  "monitor-off": '<path d="M17 17H4a2 2 0 0 1-2-2V5c0-1.5 1-2 1-2"/><path d="M22 15V5a2 2 0 0 0-2-2H9"/><path d="M8 21h8"/><path d="M12 17v4"/><path d="m2 2 20 20"/>',
  "server-off":
    '<path d="M7 2h13a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-5"/><path d="M10 10 2.5 2.5C2 2 2 2.5 2 5v3a2 2 0 0 0 2 2h6z"/><path d="M22 17v-1a2 2 0 0 0-2-2h-1"/><path d="M4 14a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h16.5l1-.5.5.5-8-8H4z"/><path d="M6 18h.01"/><path d="m2 2 20 20"/>',
});
/* What news a session brings while you look elsewhere: [id, what, its line]. */
const SYS_NEWS = [
  ["s:Summarize this week's email", "ask", "Two of them look like invoices. Should I file them?"],
  ["s:Redesign the app layout", "stop", "Stopped, the preview server did not start"],
];
const sysAll = () => Object.entries(D.by).flatMap(([ws, b]) => [...b.bots, ...b.sessions].map((x) => [ws, x]));
/* The system state of this load, made on first use: load() makes a new U, and with it a new one. */
const sys = () => U.sys ?? sysSeed();
function sysSeed() {
  /* Kept before anything else runs: PX() asks the version, which asks this. */
  const o = (U.sys = { off: SYS_Q === "offline" || !navigator.onLine, net: false, up: "", pct: 0, got: false, ready: U.update, on: {} });
  if (SYS_Q === "update") {
    U.update = o.ready = false;
    o.up = "available";
  }
  if (SYS_Q === "machine-off" && macOf("m2")) {
    Object.assign(macOf("m2"), { up: false, seen: "2 hours ago" });
    o.on = { "b:Home server": "m2", "s:Rename the photo folders": "m2" };
  }
  /* The workspace was taken off Studio, where Home server lives; setup-fail fails the first setup there. */
  if ((SYS_Q === "not-here" || SYS_Q === "setup-fail") && macOf("m2")) {
    macOf("m2").ws = macOf("m2").ws.filter((w) => w !== "w:Crew");
    o.on = { "b:Home server": "m2" };
    o.failOnce = SYS_Q === "setup-fail";
  }
  if (SYS_Q === "quota") {
    const x = sysAll().find(([, y]) => y.id === "s:Redesign the app layout")?.[1];
    if (x) {
      Object.assign(x, { what: "", line: "Paused until 6 pm", wake: "6 pm" });
      delete x.msgs;
    }
  }
  /* News: on its own a while after opening, or at once for review. Not under automation, so captures stay still. */
  const at = SYS_Q.startsWith("notify") ? [800, 7000] : !navigator.webdriver && S.state === "busy" ? [20000, 34000] : [];
  at.forEach((ms, i) => setTimeout(() => U.sys === o && sysNews(i), ms));
  return o;
}
/* Where an item runs: its own machine, else the one that holds its workspace (This Mac first). */
const sysMac = (x) => {
  if (!x) return null;
  const l = PX().machines,
    id = sys().on[x.id];
  if (id) return l.find((m) => m.id === id) ?? null;
  return sysHome();
};
/* The machine that holds the open workspace, This Mac first. */
const sysHome = () => {
  const l = PX().machines;
  return l.find((m) => m.id === "m1" && m.ws?.includes(U.ws)) ?? l.find((m) => m.ws?.includes(U.ws)) ?? null;
};
/* A machine's name inside a sentence. */
/* A machine's icon is the one Settings › Machines gives it; off, its crossed out twin. */
const sysIco = (m, off) => (off ? (ICONS[m.ico + "-off"] ? m.ico + "-off" : "server-off") : m.ico);
const sysMid = (n) => (n === "This Mac" ? "this Mac" : n);
/* The machines this workspace uses that are off: the one that holds it, and any its bots and sessions live on. */
const sysDown = () => {
  const b = D.by[U.ws] ?? { bots: [], sessions: [] },
    l = [sysHome(), ...[...b.bots, ...b.sessions].filter((x) => sys().on[x.id]).map(sysMac)];
  return [...new Set(l)].filter((m) => m && !m.up);
};
/* The workspace isn't on a machine, the setting up there, or how it went: the line, its lead and what to do. */
function sysNotHere(m, chat) {
  const o = sys(),
    n = sysMid(m.n);
  if (o.setup === m.id) return { k: "here", lead: spin, t: `Setting up on ${n}…`, s: "Setting up…" };
  if (o.fail === m.id) return { k: "fail", lead: ic("triangle-alert", 16), t: `This workspace couldn’t be set up on ${n}.`, s: "Couldn’t set up", acts: press("sysSetup", "Try again", "", `data-id="${m.id}"`, { sm: true }), do: ["sysSetup", "Try again", `data-id="${m.id}"`] };
  return { k: "here", lead: ic(sysIco(m), 16), t: `This workspace ${chat ? "is no longer" : "isn’t"} on ${n}.`, s: "Not here", acts: press("sysSetup", "Set up", "", `data-id="${m.id}"`, { sm: true }), do: ["sysSetup", "Set up", `data-id="${m.id}"`] };
}
const sysAgo = (t) => (t ?? "").replace(/^(\d+) (\w)\w* ago$/, "$1$2");
/* Hooks */
function sysOffline() {
  return !!U && sys().off;
}
function sysOff(name) {
  const m = PX().machines.find((y) => y.n === name);
  return m && !m.up ? (m.seen ? `Off, last seen ${m.seen}` : "Off") : "";
}
/* The sidebar row's trailing slot: how long a session's machine has been off. Undefined leaves the row as it is.
   When the whole workspace is on that machine, the card at the foot says it once instead (sysCard). */
function sysTail(x) {
  if (x?.wake) return `<span class="systail">Until ${esc(x.wake)}</span>`;
  const m = x && sys().on[x.id] && sysMac(x);
  if (!m || m.up || Q.wait?.["try-" + m.id]) return undefined;
  return `<span class="systail">Off${m.seen ? " " + sysAgo(m.seen) : ""}</span>`;
}
/* The row above the composer: what stands in the way, and what to do. block: the composer gives its place to it. */
function sysWhat(x) {
  const o = sys();
  if (x?.gone) {
    const n = FIRST[x.by];
    return { k: "gone", lead: ic("archive", 16), t: `${x.gone} is no longer available, so this chat is read only.`, acts: press("sysCarry", `Continue with ${n}`, "", "", { k: "main", sm: true }), block: true };
  }
  const m = sysMac(x);
  if (m && !m.up) {
    if (Q.wait?.["try-" + m.id]) return { k: "off", lead: spin, t: `Connecting to ${m.n}…`, block: true };
    return { k: "off", lead: ic(sysIco(m, true), 16), t: `${m.n} is off${m.seen ? `, last seen ${m.seen}` : ""}. You can write here when it is back on.`, acts: press("macRetry", "Try again", "", `data-id="${m.id}"`, { sm: true }), block: true };
  }
  /* A chat on a machine the workspace was taken off: it stays to read. */
  if (m && x && !m.ws?.includes(U.ws)) return { ...sysNotHere(m, true), block: true };
  if (o.off)
    return {
      k: "net",
      lead: o.net ? spin : ic("wifi-off", 16),
      t: o.net ? "Reconnecting…" : "You’re offline. Files and terminals still work, and messages send when you’re back.",
      acts: o.net ? "" : press("sysNet", "Try again", "", "", { sm: true }),
    };
  const c = choice(),
    l = plans(),
    p = l.find((y) => y.by === c.by),
    alt = l.find((y) => y.by !== c.by && y.now[0] > 0),
    swap = p && !p.now[0] && alt ? press("sysSwap", `Switch to ${alt.name}`, "", `data-by="${alt.by}"`, { sm: true }) : "";
  if (x?.wake)
    return { k: "wake", lead: ic("clock", 16), t: `Paused until ${x.wake}. It carries on by itself.`, acts: swap + press("sysWake", "Stop waiting", "", "", { sm: true }) };
  if (p && !p.now[0]) return { k: "quota", lead: ic("gauge", 16), t: `${p.name} is out of usage until ${p.now[2]}.`, acts: swap };
  if (!x) {
    const h = PX().machines.find((y) => y.n === U.machine);
    if (h && !h.up) return { k: "off", tray: true, t: `${h.n} is off. This session will start on This Mac.`, s: "Off, starts on This Mac" };
    /* A new session where the workspace isn't: put it there first. The composer stays, to pick another machine. */
    if (h && !h.ws?.includes(U.ws)) return { ...sysNotHere(h, false), tray: true };
    /* The picked agent isn't on that machine: say so, and offer one that is. */
    if (h && c.by && !h.by.includes(c.by)) {
      const to = h.by[0];
      return { k: "here", tray: true, t: `${BY[c.by]} isn’t installed on ${sysMid(h.n)}.`, s: "Not installed", do: to && ["sysSwap", `Use ${BY[to]}`, `data-by="${to}"`] };
    }
  }
  return null;
}
function sysRow(host, x) {
  const w = host && $(".writer", host);
  if (!w) return;
  const r = sysWhat(x),
    u = $(".under", w);
  let e = $(":scope > .sysrow", w),
    n = u && $(":scope > .sysnote", u);
  if (!r?.tray) n?.remove();
  if (!r || r.tray) {
    e?.remove();
    delete host.dataset.sys;
  }
  if (!r) return;
  /* A new session's notice is about the machine picked for it: it sits in the chip line beside it, so nothing moves. */
  if (r.tray) {
    if (!u) return;
    if (!n) {
      n = document.createElement("span");
      n.className = "sysnote";
      n.setAttribute("role", "status");
      const on = $(':scope > .chip[data-k="on"]', u);
      if (on) on.after(n);
      else u.prepend(n);
    }
    n.dataset.k = r.k;
    put(n, `${r.lead === spin ? spin : ""}<span class="sysnt" title="${esc(r.t)}">${esc(r.s ?? r.t)}</span>${r.do ? chip(`data-act="${r.do[0]}" ${r.do[2]}`, `<b>${esc(r.do[1])}</b>`) : ""}`);
    return;
  }
  if (!e) {
    e = document.createElement("div");
    e.className = "sysrow";
    e.setAttribute("role", "status");
    w.insertBefore(e, $(":scope > .composer", w));
  }
  e.dataset.k = r.k;
  put(e, `<span class="lead">${r.lead}</span><span class="syst">${esc(r.t)}</span>${r.acts ? `<span class="sysacts">${r.acts}</span>` : ""}`);
  if (r.block) host.dataset.sys = "block";
  else delete host.dataset.sys;
}
/* The first run: state new, nothing made yet. Welcome, connect an agent, then the composer and the ways to begin. */
const sysFresh = () => S.state === "new" && !who() && Object.values(D.by).every((b) => !b.bots.length && !b.sessions.length);
const sysSigned = () => PX().agents.find((a) => a.accounts.length);
function sysStart(v, low) {
  if (!sysFresh()) {
    if (v._sys) v._k = v._sys = null;
    return false;
  }
  low.innerHTML = "";
  low._for = null;
  if (v._k !== "sys:first") {
    v.innerHTML = `<div class="start sysfirst"><span class="sysmark">${CREW}</span><h1>Welcome to Crew</h1><div class="sysstep"></div><div class="folk sysways"></div></div>`;
    v._h = null;
    v._k = "sys:first";
    v._sys = 1;
  }
  const a = sysSigned();
  put(
    $(".sysstep", v),
    a
      ? '<div id="starter"></div>'
      : sec(
          "Connect an agent",
          PX().agents.map((g) =>
            ln(
              g.n,
              "",
              Q.wait?.["sign-" + g.by]
                ? end(spin, quiet("Finish in your browser"), press("unwait", "Cancel", "", `data-id="sign-${g.by}"`, { sm: true })) /* KIT? Settings' end and quiet */
                : press("signin", "Sign in", "", `data-id="${g.by}"`, { sm: true }),
              { lead: logo(g.by, 18) },
            ),
          ),
        ),
    a ? "go" : "sign",
  );
  if (a) {
    U.picks[box()] ??= { by: a.by, m: FIRST[a.by], e: 2 };
    compose($("#starter", v), null);
  }
  put(
    $(".sysways", v),
    [
      ['data-act="newWorkspace"', "folder-plus", "New workspace"],
      ['data-act="newBot"', "bot", "Meet your first bot"],
      ['data-page="machines/add"', "server", "Connect another machine"],
    ]
      .map(([at, i, n]) => chip(at, `${ic(i, 15)}<b>${n}</b>`, { md: true }))
      .join(""),
  );
  return true;
}
/* Notifications: in the window, a toast you can open; behind other windows, what macOS shows. Settings › Notifications decides. */
function sysNews(i) {
  const [id, w, line] = SYS_NEWS[i],
    [ws, x] = sysAll().find(([, y]) => y.id === id) ?? [];
  if (!x || x.what !== "work") return;
  const had = x.msgs?.filter((m) => !m.work);
  Object.assign(x, { what: w, line, age: "now" });
  delete x.msgs;
  if (had) x.msgs = [...had, ...msgs(x).slice(1)];
  const px = PX(),
    ev = px.ev[w === "ask" ? "ask" : "fail"],
    away = SYS_Q === "notify-os" || (SYS_Q !== "notify" && (document.hidden || !document.hasFocus()));
  if (px.all && ev.on && !(who()?.id === x.id && ws === U.ws && inChats() && !away)) {
    if (away) osNote(line, x.name);
    else if (px.toasts)
      toastAct(line, null, null, {
        lead: x.kind === "bot" ? face(x, 18) : logo(x.by, 16),
        title: x.name,
        tone: w,
        open: () => {
          go(ws);
          show(it(x.id));
          draw();
        },
      });
  }
  draw();
}
/* The update: available, downloading, ready (U.update, as before), then on the new version. The sidebar card and About agree. */
function sysVer() {
  const o = sys();
  if (U.update || o.up) return "0.42";
  return o.got || (S.state !== "new" && SYS_Q !== "update") ? SYS_NEXT : "0.42";
}
function sysFound() {
  const o = sys();
  if (U.update || o.up || sysVer() === SYS_NEXT) return false;
  o.up = "available";
  return true;
}
const sysBar = (p) => `<span class="sysbar" role="progressbar" aria-valuenow="${p}" aria-label="Downloaded"><i style="--p:${p}%"></i></span>`; /* KIT? a meter that is not about what is left */
function sysAbout() {
  const o = sys();
  if (o.up === "available") return [`Version ${SYS_NEXT} is available`, press("sysGet", "Download", "", "", { k: "main" })];
  if (o.up === "downloading") return [`Downloading ${SYS_NEXT}`, end(sysBar(o.pct), press("sysStop", "Cancel", "", "", { sm: true }))];
  return undefined;
}
function sysCard() {
  const o = sys();
  /* Back from a restart on the new version: say so once. */
  if (o.ready && !U.update) setTimeout(() => toastAct(`Crew is on ${SYS_NEXT}`, "What’s new", () => ((U.page = "about/news"), draw())), 300);
  o.ready = U.update;
  const net = o.off ? `<div class="card up sysnet">${ic("wifi-off", 16)}<b>Offline</b>${o.net ? spin : ""}</div>` : "",
    host = sysDown()
      .map((m) => `<div class="card up sysnet">${Q.wait?.["try-" + m.id] ? spin : ic(sysIco(m, true), 16)}<b>${esc(m.n)} is off</b>${Q.wait?.["try-" + m.id] ? "" : press("macRetry", "Try again", "", `data-id="${m.id}"`, { k: "quiet", sm: true, tone: "info" })}</div>`)
      .join("");
  const up = U.update
    ? `<div class="card up">${ic("circle-arrow-up", 16)}<b>Update ready</b>${press("restart", "Restart", "", "", { k: "quiet", sm: true, tone: "info" })}</div>`
    : o.up === "available"
      ? `<div class="card up">${ic("circle-arrow-up", 16)}<b>Update available</b>${press("sysGet", "Download", "", "", { k: "quiet", sm: true, tone: "info" })}</div>`
      : o.up === "downloading"
        ? `<div class="card up">${ic("circle-arrow-up", 16)}<b>Downloading</b>${sysBar(o.pct)}</div>`
        : "";
  return net + host + up;
}
/* Back online: the toast, and what waited goes. */
function sysBack() {
  const o = sys();
  if (!o.off) return;
  o.off = o.net = false;
  toast("Back online");
  window.chatFlush?.();
  draw();
}
addEventListener("offline", () => {
  if (!U) return;
  sys().off = true;
  draw();
});
addEventListener("online", () => U && sysBack());
Object.assign(ACT, {
  sysNet() {
    const o = sys();
    o.net = true;
    later(1500, () => {
      o.net = false;
      navigator.onLine ? sysBack() : draw();
    });
  },
  /* A retired model's chat goes on in a new session, with the newest model of the same agent. */
  /* The same chat carries on with the agent's current model: its history stays, and it says so. */
  sysCarry() {
    const x = who();
    if (!x?.gone) return;
    const m = FIRST[x.by];
    Object.assign(choice(), { by: x.by, m });
    msgs(x).push({ t: `I’m on ${m} now and have read the chat so far. Where should we pick up?` });
    delete x.gone;
    later(0, () => $(".composer textarea")?.focus());
  },
  sysSwap(q, b) {
    const by = b.dataset.by,
      c = choice(),
      x = who();
    Object.assign(c, { by, m: FIRST[by] });
    if (!x?.wake) return;
    /* A paused session carries on now, with the other agent. */
    x.wake = null;
    x.by = by;
    x.what = "work";
    msgs(x).push({ work: `Carrying on with ${BY[by]}` });
    later(1800, () => {
      x.msgs = x.msgs.filter((m) => !m.work);
      x.msgs.push({ t: `Done. I carried on with ${BY[by]}.` });
      x.what = who()?.id === x.id ? "" : "new";
      x.line = "Done";
      draw();
    });
  },
  /* Put the workspace on a machine: a while, then there (or, once under setup-fail, not). */
  sysSetup(q, b) {
    const o = sys(),
      id = b.dataset.id,
      ws = U.ws;
    o.setup = id;
    o.fail = null;
    later(2200, () => {
      if (U.sys !== o) return;
      o.setup = null;
      const m = macOf(id);
      if (o.failOnce) (o.failOnce = false), (o.fail = id);
      else if (m && !m.ws.includes(ws)) m.ws.push(ws);
      draw();
    });
  },
  sysWake() {
    const x = who();
    if (x) x.wake = null;
  },
  sysGet() {
    const o = sys();
    o.up = "downloading";
    o.pct = 0;
    const step = () =>
      setTimeout(() => {
        if (U.sys !== o || o.up !== "downloading") return;
        o.pct = Math.min(100, o.pct + 14);
        if (o.pct === 100) {
          o.up = "";
          o.got = true;
          U.update = true;
          o.ready = true;
        } else step();
        draw();
      }, 320);
    step();
  },
  sysStop() {
    sys().up = "available";
  },
});
