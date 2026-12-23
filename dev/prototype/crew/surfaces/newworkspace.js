// PROTOTYPE, throwaway. New workspace: on the dialogs' one sheet, its round picture, the name, what it starts with and Create.
/* Built like the app's NewWorkspace.tsx and GithubPage.tsx. Its draft (U.nw) stays when it closes: what was typed, the
   image, the folders and repositories, the machines. Also the way to link a folder or a repository to a workspace that
   exists (U.nw.to: the workspace's id): the same sheet, with only the list and "Add to workspace". */

/* GitHub, as this prototype finds it: the person's own repositories first, then the rest of GitHub when they search. */
const GH = {
  mine: [
    ["ana-silva/crew", "The desktop app"],
    ["ana-silva/notes", "Notes and drafts"],
    ["ana-silva/lisbon-trip", "Plans for March"],
    ["ana-silva/recipes", ""],
    ["acme/storefront", "The shop, on Next.js"],
    ["acme/docs-site", "docs.acme.dev"],
    ["acme/brand", "Logos, type and colours"],
  ],
  long: [
    ["acme-international-holdings/marketing-website-redesign-2027-final-final", "Everything for the relaunch, with every page the agency ever sent us"],
    ["tanaka-k/週次レポート", "毎週のレポート"],
    ["x/q", ""],
  ],
  more: [
    ["vercel/next.js", "The React framework"],
    ["sveltejs/svelte", "Web development for the rest of us"],
    ["tauri-apps/tauri", "Smaller, faster desktop apps"],
    ["denoland/deno", "A modern runtime for JavaScript"],
    ["facebook/react", "The library for web and native user interfaces"],
    ["nodejs/node", "Node.js JavaScript runtime"],
    ["microsoft/vscode", "Visual Studio Code"],
    ["rust-lang/rust", "Reliable and efficient software"],
    ["withastro/astro", "The web framework for content-driven websites"],
  ],
};
const ghMine = () => (S.state === "stress" ? [...GH.mine, ...GH.long] : GH.mine);
/* The machines that are on now, from Settings' machines when it is there. */
const nwMacs = () => (typeof PX === "function" ? PX().machines.filter((m) => m.up !== false) : [{ n: "This Mac", ico: "laptop" }]);
const nw = () =>
  (U.nw ??= { name: "", typed: false, img: null, items: [], on: ["This Mac"], gh: null, busy: false, bad: "", to: null });
/* What a row calls it: a folder by its name, a repository as GitHub writes it, {account}/{repo}. */
const nwTitle = (x) => x.name;
const nwSame = (a, b) => a.name.toLowerCase() === b.name.toLowerCase();
/* The name is the first folder's or repository's until the person types one. */
const nwAuto = () => {
  const x = nw().items[0];
  return x ? x.name.split("/").pop() : "";
};
const nwName = () => (nw().typed ? nw().name : nwAuto());
Object.assign(back, {
  "nw.name": [
    nwName,
    (v) => {
      Object.assign(nw(), { name: v, typed: true, bad: "" });
    },
  ],
  "nw.q": [() => nw().gh?.q ?? "", (v) => Object.assign(nw().gh, { q: v, at: 0 })],
});
const nwMachines = (l) => (l.length > 2 ? `${l.length} machines` : l.join(" and "));

/* Its picture, as the sidebar will show it: the image, else its initials, else the sign that an image goes there. */
const nwTile = (name, img) =>
  img || name.trim() ? tile({ name: name || " ", img }, 88) : `<span class="tile" style="--z:88px">${ic("image", 26)}</span>`;

function nwRow(x, i, twin) {
  const only = x.kind === "folder" && nw().on.some((m) => m !== "This Mac");
  return ln(nwTitle(x), twin ? x.place : "", `${only ? `<span class="pmut">Only on this Mac</span>` : ""}${btn("nwDrop", "x", `Remove ${x.name}`, `data-i="${i}"`, 14)}`, { lead: ic(x.kind === "repo" ? "git-branch" : "folder", 15), k: esc(x.key) });
}

function nwSheet() {
  const n = nw(),
    to = n.to ? D.spaces.find((w) => w.id === n.to) : null,
    name = nwName(),
    can = to ? n.items.length > 0 : name.trim() && n.on.length,
    go = bt(`data-act="nwMake" ${can && !n.busy ? "" : "disabled"} ${n.busy ? 'aria-busy="true"' : ""}`, `<span class="bl">${to ? "Add to workspace" : "Create workspace"}</span>${n.busy ? spin : ""}`, { k: "main", c: "bmake" }),
    body =
      (to
        ? ""
        : sec("", [
            ln("Name", "", `<input class="fld nwname" data-box="nw.name" aria-label="Name" placeholder="Lisbon trip" maxlength="80" spellcheck="false" value="${esc(name)}">`, { k: "name" }),
            nwMacs().length < 2
              ? ""
              : ln(n.on.length === 1 ? "Machine" : "Machines", "", `<button type="button" class="bt" data-pop="nwm" aria-haspopup="menu" aria-expanded="${U.pop === "nwm"}" title="${esc(n.on.join(", "))}">${ic(n.on.length === 1 ? (nwMacs().find((m) => m.n === n.on[0])?.ico ?? "laptop") : "server", 15)}<b>${esc(nwMachines(n.on) || "None")}</b>${ic("chevron-down", 13)}</button>`, { k: "mac" }),
          ])) +
      sec(to ? "" : "Folders", [
        ...n.items.map((x, i) => nwRow(x, i, n.items.some((y) => y !== x && nwSame(x, y)))),
        `<div class="ln nwadd" data-k="add">${press("nwFolder", "Add folder", "folder", "", { sm: true })}${press("nwGit", "From GitHub", "git-branch", "", { sm: true })}</div>`,
      ]);
  return `<div class="nwin" ${n.gh || n.busy ? "inert" : ""}>${pageFixed(to ? "Add to workspace" : "New workspace", body, { right: btn("nwShut", "x", "Close"), foot: `${n.bad ? `<small class="berr" role="alert" title="${esc(n.bad)}">${esc(n.bad)}</small>` : ""}${go}` })}</div>${n.gh ? ghPage() : ""}`;
}

/* The page that covers the sheet: the person's repositories, a search of the rest of GitHub, or a link pasted. */
function ghFound() {
  const g = nw().gh,
    q = g.q.trim(),
    link = q.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i) || q.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i),
    has = (q2) => (r) => r[0].toLowerCase().includes(q2) || r[1].toLowerCase().includes(q2);
  if (link) return { link: `${link[1]}/${link[2]}` };
  const lq = q.toLowerCase();
  return { mine: ghMine().filter(has(lq)), more: lq ? GH.more.filter(has(lq)) : [] };
}
function ghPage() {
  const g = nw().gh,
    f = ghFound(),
    have = (full) => nw().items.some((x) => x.kind === "repo" && x.name.toLowerCase() === full.toLowerCase());
  let i = 0;
  const opt = (full, desc, o = {}) => {
    const n = i++;
    return `<button type="button" class="ghopt" role="option" id="gh${n}" tabindex="-1" data-gh="${esc(full)}" aria-selected="${have(full)}" ${g.at === n ? "data-at" : ""}>${ic(o.link ? "link" : "git-branch", 16)}<span class="t"><b>${esc(full)}</b>${desc ? `<small>${esc(desc)}</small>` : ""}</span><span class="ok">${have(full) ? ic("check", 15) : ""}</span></button>`;
  };
  let body;
  if (!g.signed && !f.link)
    body = `<div class="ghnote"><p>To see your repositories, run <code>gh auth login</code> in Terminal. Or paste a link above.</p>${g.checking ? `<span class="wait">${spin}</span>` : press("ghCheck", "Check again", "", "", { sm: true })}</div>`;
  else if (!g.ready && !f.link) body = `<div class="ghnote" role="status"><span class="wait">${spin}Finding your repositories</span></div>`;
  else if (f.link) body = `<div class="ghl" role="listbox" aria-label="Repositories">${opt(f.link, `github.com/${f.link}`, { link: true })}</div>`;
  else if (!f.mine.length && !f.more.length)
    body = `<div class="ghnote"><p>${g.q.trim() ? `Nothing called “${esc(g.q.trim())}”. You can also paste a link.` : "You don’t have any repositories on GitHub yet."}</p></div>`;
  else
    body = `<div class="ghl" role="listbox" aria-label="Repositories" aria-multiselectable="true">${f.mine.map((r) => opt(...r)).join("")}${f.more.length ? `${hd("More on GitHub")}${f.more.map((r) => opt(...r)).join("")}` : ""}</div>`;
  return `<div class="ghpage">${pageFixed("From GitHub", `<div class="ghfind">${findBox(`data-box="nw.q" data-ghq ${i ? `aria-activedescendant="gh${g.at}"` : ""}`, "Search, or paste a link", g.q)}</div><div class="sec"><div class="card">${body}</div></div>`, { lead: btn("ghBack", "arrow-left", "Back"), right: btn("nwShut", "x", "Close"), foot: bt('data-act="ghBack"', "Done", { k: "main" }) })}</div>`;
}

function newWs(win) {
  const n = nw();
  win.setAttribute("aria-label", n.to ? "Link a folder or repository" : "New workspace");
  win.dataset.to = n.to ? "yes" : "no";
  const name = n.to ? D.spaces.find((w) => w.id === n.to)?.name ?? "" : nwName();
  const img = n.to ? D.spaces.find((w) => w.id === n.to)?.img : n.img;
  put(
    $("nav", win),
    idPane(
      `<button type="button" data-act="nwPic" aria-label="${img ? "Change image" : "Add image"}" title="${img ? "Change image" : "Add image"}">${nwTile(name, img)}</button>`,
      name,
      "New workspace",
      n.to || !n.img ? "" : bt('data-act="nwUnpic"', "Remove image", { k: "quiet", sm: true }),
    ),
    "nw",
  );
  put($(".nwsheet", win), nwSheet(), n.gh ? "gh" : "nw");
}
const nwFirst = () => {
  const win = $("#dialog .nwwin");
  ($("[data-ghq]", win) || $(".nwname:is(input)", win) || $("[data-act=nwFolder]", win) || win)?.focus({ preventScroll: true });
};

/* What can be added: a folder, a repository from GitHub. A second of the same is not added: the problem says where it is. */
function nwAdd(x) {
  const n = nw(),
    key = (x.kind + ":" + x.where).toLowerCase(),
    dup = n.items.find((y) => y.key === key);
  if (dup) {
    n.bad = `Already added as “${dup.name}”`;
    return false;
  }
  n.items.push({ ...x, key });
  n.bad = "";
  /* The list scrolls in a window that keeps its height: what was added last is seen. */
  later(0, () => {
    const l = $("#dialog .nwin .scroll");
    if (l) l.scrollTop = l.scrollHeight;
  });
  return true;
}
const nwFolderOf = (name, path = `~/${name}`) => ({ kind: "folder", name, where: path, place: path.replace(/\/[^/]*$/, "") || "~" });
const nwRepoOf = (full) => ({ kind: "repo", name: full, where: `github.com/${full}`, place: "github.com" });

/* The system's own folder window: Chrome's when it has one, else a folder input. Nothing is made up. */
let nwDir, nwPicIn;
function nwChooseFolder() {
  if (window.showDirectoryPicker)
    return showDirectoryPicker({ mode: "read" })
      .then((h) => {
        nwAdd(nwFolderOf(h.name));
        draw();
      })
      .catch(() => {});
  nwDir ??= Object.assign(document.createElement("input"), { type: "file", webkitdirectory: true, hidden: true });
  nwDir.onchange = () => {
    const p = nwDir.files[0]?.webkitRelativePath?.split("/")[0];
    if (p) nwAdd(nwFolderOf(p));
    nwDir.value = "";
    draw();
  };
  nwDir.click();
}
function nwImage(f) {
  if (!f) return;
  if (!/^image\//.test(f.type)) {
    nw().bad = `“${f.name}” isn’t an image`;
    return draw();
  }
  const r = new FileReader();
  r.onload = () => {
    if (nw().to) {
      const w = D.spaces.find((x) => x.id === nw().to);
      if (w) w.img = r.result;
    } else nw().img = r.result;
    nw().bad = "";
    draw();
  };
  r.readAsDataURL(f);
}
function nwChooseImage() {
  nwPicIn ??= Object.assign(document.createElement("input"), { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp,image/svg+xml", hidden: true });
  nwPicIn.onchange = () => {
    nwImage(nwPicIn.files[0]);
    nwPicIn.value = "";
  };
  nwPicIn.click();
}

function nwOpenGh() {
  const n = nw();
  n.gh = { q: "", at: 0, signed: S.state !== "new" || !!U.ghSigned, ready: !!U.ghReady, checking: false };
  n.bad = "";
  if (n.gh.signed && !n.gh.ready)
    later(650, () => {
      U.ghReady = true;
      if (nw().gh) nw().gh.ready = true;
      draw();
      nwFirst();
    });
}
function ghToggle(full) {
  const n = nw(),
    i = n.items.findIndex((x) => x.kind === "repo" && x.name.toLowerCase() === full.toLowerCase());
  if (i >= 0) n.items.splice(i, 1);
  else nwAdd(nwRepoOf(full));
  if (ghFound().link) {
    n.gh = null;
    later(0, nwFirst);
  }
}

/* Create: the workspace, its folders and repositories, on the machines chosen, and it opens. Linking adds them to it. */
function nwMake() {
  const n = nw(),
    name = nwName().trim();
  if (n.busy || (n.to ? !n.items.length : !name || !n.on.length)) return; // as its button
  n.busy = true;
  n.bad = "";
  later(800, () => {
    n.busy = false;
    const known = new Set([...ghMine(), ...GH.more].map((r) => r[0].toLowerCase())),
      lost = n.items.find((x) => x.kind === "repo" && !known.has(x.name.toLowerCase()));
    if (lost) {
      n.bad = `Couldn’t get ${lost.where}. Check that it exists and that you can see it.`;
      return draw();
    }
    const folders = n.items.filter((x) => x.kind === "folder").map((x) => x.where),
      repos = n.items.filter((x) => x.kind === "repo").map((x) => x.name);
    if (n.to) {
      const was = U.ws;
      U.ws = n.to;
      const h = home();
      for (const f of folders) if (!h.folders.includes(f)) h.folders.push(f);
      h.repos = [...new Set([...(h.repos ?? []), ...repos])];
      U.ws = was;
      U.nw = null;
      U.page = "ws-folders";
      return draw();
    }
    let id = "w:" + name;
    if (D.spaces.some((w) => w.id === id)) id += ":" + uid();
    D.spaces.push({ name, id, ...(n.img ? { img: n.img } : {}), machines: [...n.on] });
    if (typeof PX === "function") for (const m of PX().machines) if (n.on.includes(m.n)) m.ws.push(id);
    D.by[id] = { bots: [], sessions: [] };
    const was = U.ws;
    U.ws = id;
    Object.assign(home(), { folders, repos });
    U.ws = was;
    go(id);
    U.nw = null;
    U.page = null;
    draw();
  });
}

Object.assign(ACT, {
  newWorkspace() {
    shut();
    if (U.nw?.to) U.nw = null;
    U.page = "ws-new";
  },
  /* Link a folder or a repository to the workspace that is open: the same sheet, from its settings. */
  linkWorkspace() {
    U.nw = { ...nw(), name: "", typed: false, img: null, items: [], gh: null, busy: false, bad: "", to: U.ws };
    U.page = "ws-new";
  },
  nwShut() {
    if (nw().to) {
      U.nw = null;
      U.page = "ws-folders";
    } else U.page = null;
  },
  nwPic: nwChooseImage,
  nwUnpic() {
    nw().img = null;
  },
  nwFolder: nwChooseFolder,
  nwGit: nwOpenGh,
  nwDrop(q, b) {
    nw().items.splice(+b.dataset.i, 1);
    nw().bad = "";
    later(0, () => $("#dialog .nwwin")?.focus({ preventScroll: true }));
  },
  nwMake,
  ghBack() {
    nw().gh = null;
    later(0, () => $('#dialog [data-act="nwGit"]')?.focus({ preventScroll: true }));
  },
  ghCheck() {
    const g = nw().gh;
    g.checking = true;
    later(700, () => {
      U.ghSigned = g.signed = true;
      g.checking = false;
      U.ghReady = g.ready = true;
      draw();
    });
  },
});

/* The machines it goes on: each gets it ready when it is made. The last one can't be taken off, nor this Mac while it holds the folders. */
Object.assign(RIGHT, { nwm: 1 });
Object.assign(POPS, {
  nwm: () => {
    const n = nw(),
      folders = n.items.some((x) => x.kind === "folder");
    /* A machine it can't go on says why in Settings' own words; one it must stay on says what holds it there. */
    const all = typeof PX === "function" ? PX().machines : nwMacs();
    return all.map((x) => {
      const m = x.n,
        down = x.up === false,
        on = !down && n.on.includes(m),
        kept = on && (n.on.length === 1 ? "Only one" : m === "This Mac" && folders ? "Has the folders" : ""),
        why = down ? (typeof macState === "function" ? macState(x) : x.state ?? "Not responding") : kept;
      return mi(`data-nwm="${esc(m)}" ${why ? 'aria-disabled="true"' : ""}`, x.ico, m, { on, ...(why ? { s: why } : {}) });
    }).join("");
  },
});

/* Its own keys and clicks, before the app's: the machines menu stays open, the GitHub list moves with the arrows,
   Enter in the name creates, Escape in the GitHub page clears its search and then goes back, and Tab stays inside. */
document.addEventListener(
  "click",
  (e) => {
    const m = e.target.closest("[data-nwm]");
    if (m) {
      e.stopPropagation();
      if (m.getAttribute("aria-disabled") === "true") return;
      const n = nw(),
        k = m.dataset.nwm;
      n.on = n.on.includes(k) ? n.on.filter((x) => x !== k) : nwMacs().map((x) => x.n).filter((x) => x === k || n.on.includes(x));
      return draw();
    }
    const o = e.target.closest("[data-gh]");
    if (o) {
      e.stopPropagation();
      ghToggle(o.dataset.gh);
      draw();
      $("#dialog [data-ghq]")?.focus({ preventScroll: true });
    }
  },
  true,
);
/* One row is lit, moved by the arrows and by the pointer alike; a pointer that stays still moves nothing. */
document.addEventListener("pointermove", (e) => {
  const o = e.target.closest?.("[data-gh]"),
    g = U?.nw?.gh; // U is not there until the app starts
  if (!o || !g || (!e.movementX && !e.movementY)) return;
  const i = +o.id.slice(2);
  if (i === g.at) return;
  g.at = i;
  draw();
});
function trap(e, box) {
  const l = $$('button:not([disabled]), input, textarea, [tabindex="0"]', box).filter(
    (x) => !x.closest("[inert]") && x.offsetParent !== null,
  );
  if (!l.length) return;
  const i = l.indexOf(document.activeElement);
  if (e.shiftKey ? i <= 0 : i === l.length - 1 || i < 0) {
    e.preventDefault();
    l[e.shiftKey ? l.length - 1 : 0].focus();
  }
}
document.addEventListener(
  "keydown",
  (e) => {
    if (!dlg()) return;
    const k = e.key,
      t = e.target,
      box = $(U.page === "ws-new" ? "#dialog .nwwin" : "#dialog .win");
    if (k === "Tab" && !U.pop) return trap(e, box);
    if (U.page !== "ws-new" || e.isComposing) return;
    const n = nw(),
      g = n.gh;
    if (g && !U.pop) {
      const l = $$("[data-gh]", box);
      if (k === "Escape") {
        e.stopPropagation();
        if (g.q) {
          g.q = "";
          g.at = 0;
          const f = $("[data-ghq]", box); // a draw leaves the field you are in as it is
          f.value = "";
          f.focus({ preventScroll: true });
        } else ACT.ghBack();
        return draw();
      }
      if ((k === "ArrowDown" || k === "ArrowUp") && l.length) {
        e.preventDefault();
        e.stopPropagation();
        g.at = (g.at + (k === "ArrowDown" ? 1 : l.length - 1)) % l.length;
        draw();
        return $("[data-at]", box)?.scrollIntoView({ block: "nearest" });
      }
      if (k === "Enter" && t.matches("[data-ghq]") && l[g.at]) {
        e.preventDefault();
        e.stopPropagation();
        ghToggle(l[g.at].dataset.gh);
        return draw();
      }
    }
    if (k === "Enter" && t.matches(".nwname")) {
      e.preventDefault();
      e.stopPropagation();
      nwMake();
      return draw();
    }
  },
  true,
);
/* A folder or an image dropped on the window: the image becomes its face, a folder goes in the list. */
document.addEventListener("dragover", (e) => {
  const win = e.target.closest?.("#dialog .nwwin");
  if (!win || U.page !== "ws-new") return;
  e.preventDefault();
  win.dataset.over = "yes";
});
document.addEventListener("dragleave", (e) => {
  const win = e.target.closest?.("#dialog .nwwin");
  if (win && !win.contains(e.relatedTarget)) delete win.dataset.over;
});
document.addEventListener("drop", (e) => {
  const win = e.target.closest?.("#dialog .nwwin");
  if (!win || U.page !== "ws-new") return;
  e.preventDefault();
  delete win.dataset.over;
  for (const it of e.dataTransfer.items) {
    const en = it.webkitGetAsEntry?.();
    if (en?.isDirectory) nwAdd(nwFolderOf(en.name));
    else if (it.kind === "file" && !nw().to) nwImage(it.getAsFile());
    else if (it.kind === "file") nw().bad = "Drop a folder here";
  }
  draw();
});
