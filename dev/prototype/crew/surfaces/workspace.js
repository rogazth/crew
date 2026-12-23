// PROTOTYPE, throwaway. The workspace's own window: a dialog with the same pieces and rhythm as Settings, smaller.
// Its head is the workspace's face and name; its pages are General, Folders, Connectors, Rules, Machines and Changes.
Object.assign(back, {
  "w.name": [() => space().name, (v) => (space().name = v)],
});
const WNAV = [
  ["general", "sliders-horizontal", "General"],
  ["folders", "folder", "Folders"],
  ["connectors", "plug", "Connectors"],
  ["rules", "book-text", "Rules"],
  ["machines", "server", "Machines"],
  ["changes", "history", "Changes"],
];

/* Settings' data when it is there: the same machines and accounts, so a change here shows there. */
const wPX = () => (typeof PX === "function" ? PX() : { machines: [], conns: [] });
const wHas = (ws) => ws === "all" || ws.includes(U.ws);
const wMacs = () => wPX().machines.filter((m) => m.ws.includes(U.ws));

/* What its bots changed here, to undo. Seeded once for each workspace and data set. */
const WCH = {};
const wChanges = () =>
  (WCH[S.state + U.ws] ??= (() => {
    const b = bag(U.ws).bots;
    if (!b.length || space().home) return [];
    const long = S.state === "stress",
      l = [
      { id: "c1", by: b[0], what: "changed the description", k: "about", was: "", now: long ? "Everything about the storefront, the docs site, the blog, the newsletter and the long tail of small sites nobody remembers making" : "Plans, notes and the code for it.", t: "2h" },
      { id: "c2", by: b[1] ?? b[0], what: "added a rule", k: "rule", now: "Write commit messages in English.", t: "Yesterday" },
      { id: "c3", by: b[0], what: "changed the icon", k: "icon", t: "Mon", done: true },
    ],
      h = home();
    /* What they changed is what the workspace holds now. */
    if (!h.about) h.about = l[0].now;
    if (!h.rules.includes(l[1].now)) h.rules.push(l[1].now);
    return l;
  })());

function wpage(p) {
  const w = space(),
    h = home();
  if (p === "folders") {
    const repos = h.repos ?? [],
      rows = [
        ...h.folders.map((f, i) =>
          ln(f, "", btn("unfolder", "x", "Remove from workspace", `data-i="${i}"`, 14), { lead: ic("folder", 16), k: "f" + f, c: "wfile" }),
        ),
        ...repos.map((r, i) =>
          ln(r, "", btn("unrepo", "x", "Remove from workspace", `data-i="${i}"`, 14), { lead: ic("git-branch", 16), k: "r" + r, c: "wfile" }),
        ),
      ];
    return [
      "Folders",
      rows.length ? sec("", rows) : none(ic("folder", 22), "No folders or repositories yet", "", press("linkWorkspace", "Add folder or repo", "plus")),
      rows.length ? press("linkWorkspace", "Add folder or repo", "plus") : "",
    ];
  }
  if (p === "connectors") {
    const l = wPX().conns;
    if (!l.length) return ["Connectors", none(ic("plug", 22), "No connectors yet", "", press("wsConnect", "Add a connector", "plus")), ""];
    return [
      "Connectors",
      /* Settings' own rows (connRow), one for each account, two to a row where they fit. */
      `<div class="pconns">${sec(
        "",
        l.flatMap((c) =>
          c.accounts.map((a) => connRow(c, { a, sign: "wsSignIn", end: toggle("", `${c.n}, ${a.n}`, { on: wHas(a.ws), a: `data-acct="${esc(c.id)}:${esc(a.id)}"` }) })),
        ),
      )}</div>`,
      press("wsConnect", "Add a connector", "plus"),
    ];
  }
  if (p === "rules")
    return [
      "Rules",
      sec("", [
        ...h.rules.map((r, i) =>
          ln("", "", btn("unrule", "x", "Remove rule", `data-i="${i}"`, 14), { c: "rule", k: `r${i}`, body: `<input class="inp" data-box="rule.${i}" value="${esc(r)}" aria-label="Rule ${i + 1}" spellcheck="false">` }),
        ),
        `<div class="ln addln" data-k="new"><input class="fld" data-newrule placeholder="Add a rule" aria-label="Add a rule" value=""></div>`,
      ]),
      "",
    ];
  if (p === "machines") {
    const on = wMacs(),
      off = wPX().machines.filter((m) => !m.ws.includes(U.ws));
    return [
      "Machines",
      on.length
        ? sec(
            "",
            on.map((m) =>
              U.sure === "m:" + m.id
                ? ln(`Take ${w.name} off ${m.n}?`, "", `<span class="wend">${press("notSure", "Cancel", "", "", { sm: true })}${press("unmac", "Remove", "", `data-id="${m.id}"`, { sm: true, tone: "bad" })}</span>`, { lead: ic(m.ico), k: m.id })
                : ln(m.n, "", `<span class="pend">${typeof macCtl === "function" ? macCtl(m) : ""}${m.id === "m1" || on.length === 1 ? "" : btn("sure", "x", "Remove from workspace", `data-id="m:${m.id}"`, 14)}<span class="pchev">${ic("chevron-right", 14)}</span></span>`, {
                    lead: ic(m.ico),
                    go: `data-page="machines/${m.id}"`,
                    k: m.id,
                    c: "wmac",
                  }),
            ),
          )
        : none(ic("server", 22), "Not on any machine", "", ""),
      off.length ? bt(`data-pop="wsmac" aria-haspopup="menu" aria-expanded="${U.pop === "wsmac"}"`, "Add a machine", { icon: "plus" }) : "",
    ];
  }
  if (p === "changes") {
    const l = wChanges();
    return [
      "Changes",
      l.length
        ? sec(
            "",
            l.map((c) =>
              ln(
                `${c.by.name} ${c.what}`,
                c.k === "about" ? c.now : c.k === "rule" ? c.now : "",
                `<span class="wend"><small class="wt">${esc(c.t)}</small>${c.done ? `<small class="wt">Undone</small>` : `<button type="button" class="wun" data-act="undoChange" data-id="${c.id}">Undo</button>`}</span>`,
                { lead: face({ ...c.by, what: "" }, 20), k: c.id, c: "wch" },
              ),
            ),
          )
        : none(ic("history", 22), "No changes yet", "", ""),
      "",
    ];
  }
  return [
    "General",
    sec("", [
      ln("Name", "", w.home ? `<span class="pmut">${esc(w.name)}</span>` : input("w.name", "Workspace name", 'maxlength="80"'), { k: "name" }),
      ...(w.home ? [] : [ln("Icon", "", press("wsPic", w.img ? "Change image" : "Choose image", "image", "", { sm: true }), { k: "icon" })]),
      ln("Description", "", area("w.about", "Description", "What happens in this workspace?", 3), { tall: true, k: "about" }),
    ]) +
      (w.home
        ? ""
        : sec("", [
            ln(
              U.sure === "ws" ? `Remove ${w.name} and its bots and sessions?` : "Remove workspace",
              "",
              U.sure === "ws"
                ? `<span class="wend">${press("notSure", "Cancel", "", "", { sm: true })}${press("rmWorkspace", "Remove", "", "", { sm: true, tone: "bad" })}</span>`
                : press("sure", "Remove", "", 'data-id="ws"', { sm: true }),
              { k: "rm" },
            ),
          ])),
    "",
  ];
}

/* What opened it, to give focus back to. A menu item is gone by then: the button that opened the menu instead. */
let backTo, backK;
const wOpener = () => {
  if (backTo?.isConnected && backTo !== document.body && !backTo.closest(".pop, [inert]")) return backTo;
  if (backK?.startsWith("b:")) return $(`#side [data-open="${CSS.escape(backK)}"]`) ?? $("#side [data-pop=add]");
  return $(backK === "nw" || backK === "bot" ? "#side [data-pop=add]" : "#side [data-pop=spaces]");
};
/* #dialog holds two frames: the kit's window (the workspace's settings, a bot) and New workspace's. */
function dialog() {
  const d = $("#dialog"),
    on = dlg();
  if (U.wsFrom && U.page !== U.wsFrom.to && !on) U.wsFrom = null;
  if (!d.firstChild)
    d.innerHTML = `${frame("Workspace settings")}<div class="win nwwin" role="dialog" aria-modal="true" aria-label="New workspace" tabindex="-1"><nav></nav><section class="pane nwsheet"></section></div>`;
  const was = d.dataset.on === "yes",
    wasK = d.dataset.k,
    wasP = d.dataset.p,
    k = U.page === "ws-new" ? "new" : "win";
  d.dataset.on = on ? "yes" : "no";
  const win = $(".win:not(.nwwin)", d),
    nwin = $(".nwwin", d);
  win.inert = !on || k !== "win";
  nwin.inert = !on || k !== "new";
  if (!on) {
    if (was) wOpener()?.focus?.({ preventScroll: true });
    return;
  }
  d.dataset.k = k;
  d.dataset.p = U.page;
  if (k === "new") newWs(nwin);
  else if (U.page.startsWith("ws-bot")) botDialog(win);
  else wsDialog(win);
  if (!U.page) return; // its bot is gone, and it closed
  if (!was) {
    backTo = document.activeElement;
    backK = U.page === "ws-new" ? "nw" : U.page.startsWith("ws-bot") ? (U.botId ?? "bot") : "ws";
  }
  if (!was || wasK !== k || U.page.startsWith("ws-bot") !== !!wasP?.startsWith("ws-bot")) {
    if (k === "new") nwFirst();
    else if (U.page.startsWith("ws-bot")) botFirst();
    else win.focus({ preventScroll: true });
  }
}
function wsDialog(win) {
  let p = U.page.slice(3);
  if (!WNAV.some(([k]) => k === p)) p = "general";
  wChanges();
  const w = space(),
    [h, b, right] = wpage(p);
  win.setAttribute("aria-label", `${w.name} settings`);
  win.dataset.of = "ws";
  put(
    $("nav", win),
    `${idPane(w.home ? tile(w, 88) : `<button type="button" data-act="wsPic" aria-label="Change the icon" title="Change the icon">${tile(w, 88)}</button>`, w.name)}${WNAV.map(([k, i, n]) => rowOf(`data-wp="${k}"`, ic(i), n, { on: p === k })).join("")}`,
    "wh" + U.ws,
  );
  put($(".pane", win), pageFixed(h, b, { right: `${right}${btn("shutDialog", "x", "Close")}` }), p + U.ws);
}

/* The icon: the Mac's own picture window, and the picture shows wherever the workspace does. */
let wPicIn;
function wsChooseImage() {
  wPicIn ??= Object.assign(document.createElement("input"), { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp,image/svg+xml", hidden: true });
  wPicIn.onchange = () => {
    const f = wPicIn.files[0],
      w = space();
    wPicIn.value = "";
    if (!f || !/^image\//.test(f.type)) return;
    const r = new FileReader();
    r.onload = () => {
      w.img = r.result;
      draw();
    };
    r.readAsDataURL(f);
  };
  wPicIn.click();
}

/* Add machine: the machines it isn't on yet. */
Object.assign(RIGHT, { wsmac: 1 });
Object.assign(POPS, {
  wsmac: () =>
    wPX()
      .machines.filter((m) => !m.ws.includes(U.ws))
      .map((m) => mi(`data-act="addMac" data-id="${m.id}" ${m.up === false ? 'aria-disabled="true"' : ""}`, m.ico, m.n, m.up === false ? { s: m.state ?? "Not responding" } : {}))
      .join(""),
});

/* A connector's account: on for this workspace or not. */
document.addEventListener(
  "click",
  (e) => {
    const s = e.target.closest("#dialog [data-acct]");
    if (!s) return;
    e.stopPropagation();
    const [cid, aid] = s.dataset.acct.split(":"),
      a = wPX().conns.find((c) => c.id === cid)?.accounts.find((x) => x.id === aid);
    if (!a) return;
    if (wHas(a.ws)) a.ws = a.ws === "all" ? D.spaces.map((w) => w.id).filter((id) => id !== U.ws) : a.ws.filter((id) => id !== U.ws);
    else a.ws = [...a.ws, U.ws];
    if (Array.isArray(a.ws) && D.spaces.every((w) => a.ws.includes(w.id))) a.ws = "all";
    draw();
  },
  true,
);

Object.assign(ACT, {
  space() {
    U.page = "ws-general";
  },
  shutDialog() {
    U.sure = false;
    if (U.page === "ws-new") return ACT.nwShut();
    U.page = null;
  },
  wsPic: wsChooseImage,
  unrule(q, b) {
    home().rules.splice(+b.dataset.i, 1);
  },
  unfolder(q, b) {
    home().folders.splice(+b.dataset.i, 1);
  },
  unrepo(q, b) {
    home().repos.splice(+b.dataset.i, 1);
  },
  /* Settings' connectors, to add one. Back and Escape there come back here. */
  wsConnect() {
    U.sure = false;
    U.wsFrom = { back: U.page, to: "connectors/browse" };
    U.page = "connectors/browse";
  },
  addMac(q, b) {
    const m = wPX().machines.find((x) => x.id === b.dataset.id);
    if (m && m.up !== false && !m.ws.includes(U.ws)) m.ws.push(U.ws);
  },
  unmac(q, b) {
    const m = wPX().machines.find((x) => x.id === b.dataset.id);
    if (m && wMacs().length > 1) m.ws = m.ws.filter((id) => id !== U.ws);
    U.sure = false;
  },
  wsSignIn(q, b) {
    const a = connOf(b.dataset.pc).accounts.find((x) => x.id === b.dataset.id),
      ws = U.ws;
    wait("re-" + a.id, 2000, () => {
      a.bad = false;
      if (a.ws !== "all" && !a.ws.includes(ws)) a.ws = [...a.ws, ws];
    });
  },
  undoChange(q, b) {
    const c = wChanges().find((x) => x.id === b.dataset.id),
      h = home();
    if (!c || c.done) return;
    if (c.k === "about") h.about = c.was;
    if (c.k === "rule") h.rules = h.rules.filter((r) => r !== c.now);
    c.done = true;
  },
  /* Asking before what can't come back: the row's button becomes Cancel and the red word. */
  sure(q, b) {
    U.sure = b?.dataset?.id ?? "ws";
  },
  notSure() {
    U.sure = false;
  },
  rmWorkspace() {
    U.sure = false;
    U.page = null;
    const i = D.spaces.findIndex((w) => w.id === U.ws),
      name = D.spaces[i].name;
    D.spaces.splice(i, 1);
    for (const m of wPX().machines) m.ws = m.ws.filter((id) => id !== U.ws);
    go(D.spaces[Math.max(0, i - 1)].id);
    toast(`${name} removed`);
  },
});

/* A page of Settings opened from here (a connector to add, a machine): its back, up and Escape come back to the dialog. */
document.addEventListener(
  "click",
  (e) => {
    const g = e.target.closest("#dialog .win [data-page]");
    if (g) U.wsFrom = { back: U.page, to: g.dataset.page };
  },
  true,
);
{
  const inner = () => typeof Q === "object" && (Q.rec || Q.clash || Q.sure || Q.ren || Q.err || Q.find),
    home = () => {
      if (!U.wsFrom || U.page !== U.wsFrom.to) return false;
      U.page = U.wsFrom.back;
      U.wsFrom = null;
      if (typeof Q === "object") for (const k of Object.keys(Q)) delete Q[k];
      if (typeof unpeek === "function") unpeek();
      return true;
    },
    back0 = ACT.back,
    up0 = ACT.up;
  ACT.back = (...a) => (!inner() && home() ? undefined : back0?.(...a));
  ACT.up = (...a) => (home() ? undefined : up0?.(...a));
}
/* Escape closes the innermost thing first: a question on a row, then the face picker, then the dialog. */
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape" || !dlg() || U.pop || U.page === "ws-new") return;
    if (U.sure) U.sure = false;
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
    draw();
  },
  true,
);
