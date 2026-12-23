// PROTOTYPE, throwaway. Routines and services share one frame: the list, the one that is open.
/* Each kind adds its line under a name (about) and its words (WORDS): title, line, "New x", the action that makes one, and what an empty list says.
   It also says what goes at the end of its rows (endOf), and what follows a name when something is wrong (flagOf). */
const about = {},
  endOf = {},
  flagOf = {};
/* A routine's bot, by its name or by the name it was made with (its id). */
const routineBot = (x) => bag(U.ws).bots.find((n) => n.name === x.bot) ?? bag(U.ws).bots.find((n) => n.id === "b:" + x.bot);
/* A routine leads with the face of the bot that does it; a service, with what it is. */
const leadOf = (x, z = 20) => {
  if (U.place !== "routines") return thing("service", z - 2);
  const b = routineBot(x);
  return b ? face({ ...b, what: "" }, z) : thing("routine", z - 2);
};
const offOf = (x) => (U.place === "routines" ? !x.on : !x.up && !x.bad && !x.st),
  WORDS = {};
/* A new one is a draft: it stays out of the list until it is made, and goes away on Cancel or Escape. */
const draftNow = () => (U.sel[U.place + U.ws] === "new" && U.fresh?.of === U.place + U.ws ? U.fresh : null),
  draftWas = (x) => JSON.stringify({ ...x, of: 0 }),
  draftTyped = () => !!draftNow() && draftWas(draftNow()) !== U.freshWas;
function startDraft(k, x) {
  goPlace(k);
  U.fresh = { ...x, id: "new", of: k + U.ws };
  U.freshWas = draftWas(U.fresh);
  U.sel[k + U.ws] = "new";
}
/* Back to the list, or to the whole library. A draft with something typed asks first. */
function backOut(b) {
  if (U.place === "library") {
    if (U.libq) U.libq = "";
    else U.lib = "";
    return;
  }
  if (draftTyped()) {
    const a = b?.closest?.("[data-act]") ?? $('#view [data-act="cancelDraft"]');
    from = a.getBoundingClientRect();
    /* It opens from the edge of what was pressed: the way back is at the left, Cancel at the right. */
    RIGHT.discard = !a.closest(".wayback, .crumbs");
    U.pop = "discard";
    return;
  }
  U.sel[U.place + U.ws] = null;
  U.fresh = null;
}
const deep = () =>
  U.place === "library" ? !!(U.lib || U.libq) : ["routines", "services"].includes(U.place) && !!chosen();
function placeView() {
  if (U.place === "library") return shelfOf();
  const k = U.place,
    l = home()[k],
    w = WORDS[k],
    x = chosen(),
    add = press(w[3], w[2], "plus", "", { k: "main", sm: true });
  if (x) return k === "routines" ? routinePage(x) : servicePage(x);
  /* Empty, the way to make the first one is in the middle, not in the header too. */
  if (!l.length) return pageIn(`<h1>${esc(w[0])}</h1>`, nothing(thing(k === "routines" ? "routine" : "service", 24), w[4], press(w[3], w[2], "plus", "", { k: "main" })));
  return pageIn(
    `<h1>${esc(w[0])}</h1>`,
    `<div class="pls" data-k="${k}">${sec(
      "",
      l.map((r) => {
        const s = about[k](r);
        return ln(r.name, s, endOf[k](r), {
          k: r.id,
          go: `data-sel="${r.id}"`,
          lead: leadOf(r),
          off: offOf(r),
          c: "pl",
          body: `<span class="t"><b>${esc(r.name)}</b>${flagOf[k]?.(r) ?? ""}${s ? `<small ${r.bad ? "data-bad" : ""}>${esc(s)}</small>` : ""}</span>`,
        });
      }),
    )}</div>`,
    { right: add },
  );
}
/* A place with nothing in it, or nothing found, under the same header. */
const nothing = (icon, h, act = "") => `<div class="nofind">${none(icon, h, "", act)}</div>`,
  /* Where the way back leads, by name: none when there is nowhere to go. */
  wayBack = () => (deep() ? (U.place === "library" ? "Library" : WORDS[U.place][0]) : "");
/* A name cut short shows whole on hover; one that fits has no tooltip. */
document.addEventListener(
  "mouseover",
  (e) => {
    const h = e.target.closest?.(".ln.pl > .hit");
    if (!h) return;
    const cut = [...h.parentElement.querySelectorAll(".t b, .t small")].filter((n) => n.scrollWidth > n.clientWidth);
    cut.length ? (h.title = cut.map((n) => n.textContent).join("\n")) : h.removeAttribute("title");
  },
  true,
);
/* Where you are, on top of the center, once something is open: the place, then what is open in it (a list only has its title). The place is the way back to its list. */
STRIPS.way = () => {
  const k = U.place;
  if (inChats() || prefs() || !["routines", "services", "library"].includes(k)) return "";
  const x = k === "library" ? U.lib : chosen(),
    top = k === "library" ? "Library" : WORDS[k][0];
  return x ? crumbs([[top, deep() ? 'data-act="backOut"' : ""], [k === "library" ? x : x.name.trim() || WORDS[k][2]]], { c: "way" }) : "";
};
/* The one that is open has a menu (More): make a copy, or delete it, which asks first. */
const moreBtn = () =>
  `<button type="button" class="sq" data-pop="thing" aria-haspopup="menu" aria-label="More" title="More" aria-expanded="${U.pop === "thing"}">${ic("ellipsis")}</button>`;
RIGHT.thing = RIGHT.discard = true;
Object.assign(POPS, {
  thing() {
    const x = chosen(),
      w = WORDS[U.place];
    if (!x) return "";
    if (U.asking === x.id)
      return `<div class="pl-ask">${hd(`Delete ${esc(x.name || w[2])}?`)}<span>${press("keepIt", "Cancel", "", "", { sm: true })}${press("drop", "Delete", "", "", { sm: true, tone: "bad" })}</span></div>`;
    return `${mi('data-act="copyIt"', "copy", "Make a copy")}<hr>${mi('data-act="askDrop"', "trash-2", `Delete ${w[3]}`)}`;
  },
  discard: () =>
    draftNow()
      ? `<div class="pl-ask">${hd(`Discard this ${WORDS[U.place][3]}?`)}<span>${press("keepIt", "Keep editing", "", "", { sm: true })}${press("discard", "Discard", "", "", { sm: true, tone: "bad" })}</span></div>`
      : "",
});
/* Opening the menu again starts it over. */
document.addEventListener("click", (e) => e.target.closest?.('[data-pop="thing"]') && (U.asking = null), true);
/* Escape closes the open file first, then leaves what is open (the one that is open, a draft, a folder) for its list, when nothing on top of it is open. */
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  const file = inLib() && U.libOpen;
  if (dlg() || prefs() || U.pop || U.menu || U.peek === "yes" || U.over || !(file || deep())) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  const was = document.activeElement;
  file ? (U.libOpen = false) : backOut();
  if (!U.pop && was?.closest?.("#view")) was.blur();
  draw();
});
Object.assign(ACT, {
  backOut(q, b) {
    if (U.place === "library") U.libq = U.lib = "";
    else backOut(b);
  },
  cancelDraft(q, b) {
    backOut(b);
  },
  discard() {
    U.sel[U.place + U.ws] = null;
    U.fresh = null;
  },
  keepIt() {
    U.asking = null;
    later(0, () => $("#view [data-box]")?.focus());
  },
  askDrop() {
    U.asking = chosen()?.id;
    U.pop = "thing";
  },
  drop() {
    const k = U.place,
      x = chosen();
    home()[k] = home()[k].filter((n) => n !== x);
    U.sel[k + U.ws] = null;
    U.asking = null;
  },
  copyIt() {
    const k = U.place,
      x = chosen(),
      l = home()[k];
    if (!x) return;
    const y = { ...structuredClone(x), id: k[0] + "n" + uid(), name: `${x.name || WORDS[k][2]} copy` };
    if (k === "routines") y.runs = [];
    else Object.assign(y, { up: false, bad: false, st: null, out: "" });
    l.splice(l.indexOf(x) + 1, 0, y);
    U.sel[k + U.ws] = y.id;
  },
  list() {
    U.sel[U.place + U.ws] = null;
  },
});
