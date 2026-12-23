// PROTOTYPE, throwaway. A bot's dialog: one sheet to make one or change one (face and name in its head, what it does, memory, model, routines).
/* From a button: data-act="editBot" data-bot="<id>". From code: ACT.editBot(id), then draw().
   A bot that exists writes as you go; a new one is a draft until "Create bot", kept when the sheet closes. */
const FACE_IDS = Object.keys(FACES).map(Number);
const BDESC = "What it does";
/* What each bot of the sample data does and keeps. */
const BSEED = {
  Manager: ["Keeps the week on track: plans, reminders and who does what.", ["Send the weekly plan on Monday morning.", "Ask before moving a meeting with someone outside the team."], ["Replies are read on a phone: keep them short.", "Monday"]],
  Personal: ["Books travel, answers mail and keeps the calendar.", ["Window seat, never the middle one."], ["Prefers trains under four hours.", "Yesterday"]],
  Research: ["Reads up on a question and writes what it found, with sources.", ["Link every source it quotes."], ["Heat pumps came up three times this month.", "Dec 18"]],
  "Home server": ["Watches the backups and the disks at home.", ["Never delete a backup without asking."], []],
};
const BLONG =
  "Remembers every flight, hotel and train it booked in the last two years, with the confirmation numbers, the seat it chose and why, so the next trip starts from what went well";
const bAll = () => Object.values(D.by).flatMap((x) => x.bots);
/* The open bot: one that exists, or the draft. Its own facts are filled in the first time it opens. */
function botOf() {
  if (!U.botId) return U.botNew;
  const x = bAll().find((b) => b.id === U.botId);
  if (x && !x.model) {
    const [about, mine, learned] = BSEED[x.name] ?? ["", [], []];
    Object.assign(x, {
      about: x.about ?? about,
      model: "Opus 5.5",
      effort: "High",
      access: "auto",
      notify: true,
      mem: [
        ...mine.map((t) => ({ id: "m" + uid(), t, mine: true })),
        ...(learned.length ? [{ id: "m" + uid(), t: learned[0], day: learned[1] }] : []),
        ...(S.state === "stress" ? [{ id: "m" + uid(), t: BLONG, day: "Dec 2" }] : []),
      ],
    });
  }
  return x;
}
const bModel = (n) => MODELS.find((m) => m[1] === n) ?? MODELS[1];
/* Its values: name, what it does, model, access, notifications. */
for (const k of ["name", "about", "access", "notify", "effort"])
  back["bot." + k] = [
    () => botOf()?.[k],
    (v) => {
      const x = botOf();
      if (!x) return;
      x[k] = v;
      if (k === "name") U.botBad = "";
    },
  ];
back["bot.model"] = [() => botOf()?.model, (v) => botOf() && (botOf().model = v)];
OPTS["bot.access"] = () => Object.entries(ACCESS).map(([k, [i, n]]) => [k, n, i]);
OPTS["bot.effort"] = () => plain(...EFFORTS);
/* When it learned something: "learned yesterday", "learned Monday". */
const bDay = (d) => (/^(today|yesterday)$/i.test(d) ? d.toLowerCase() : d);
/* A hand of faces to pick from: the one it has, then four others. */
const deal = (keep) => [keep, ...FACE_IDS.filter((f) => f !== keep).sort(() => Math.random() - 0.5).slice(0, 4)];
const bRoutines = (x) => (U.botId ? home().routines.filter((r) => r.bot === x.name) : []);

/* A bot that exists has three pages; a new one is made on a single one. */
const BNAV = [
  ["general", "sliders-horizontal", "General"],
  ["memory", "brain", "Memory"],
  ["routines", "routines", "Routines"],
];
/* Faces to choose from, under the one it has. */
const bhand = (x) =>
  `<span class="bhand" role="radiogroup" aria-label="Face">${(U.botHand ?? []).map((f) => `<button type="button" role="radio" data-act="botFace" data-f="${f}" aria-checked="${f === x.face}" aria-label="Use this face" title="Use this face">${face({ face: f }, 22)}</button>`).join("")}${btn("botDeal", "dices", "Other faces", "", 14)}</span>`;
const bWho = (x) =>
  sec("", [
    ln("Name", "", input("bot.name", "Name", 'maxlength="60" placeholder="Researcher"'), { k: "name" }),
    ln("Description", "", area("bot.about", "Description", BDESC, 3), { tall: true, k: "about" }),
  ]);
const bHow = (x) =>
  sec("", [
    ln("Model", "", modelOf("bot.model", "Model"), { k: "model" }),
    ...(typeof PLAIN === "object" && PLAIN[x.model] ? [] : [ln("Effort", "", pickOf("bot.effort", "Effort"), { k: "effort" })]),
    ln("Permissions", "", pickOf("bot.access", "Permissions"), { k: "access" }),
    ln("Notifications", "", toggle("bot.notify", "Notifications"), { k: "notify" }),
  ]);
const bMem = (x, h) =>
  sec(h, [
    ...x.mem.map((m, i) =>
      ln(
        "",
        "",
        `<span class="wend">${btn("unmem", "trash-2", "Forget", `data-id="${m.id}"`, 14)}${m.mine ? "" : press("keepMem", "Keep as mine", "", `data-id="${m.id}"`, { sm: true })}</span>`,
        {
          c: "rule bmem",
          k: m.id,
          body: `<span class="bmt"><input class="inp" data-box="mem.${i}" value="${esc(m.t)}" aria-label="Memory ${i + 1}" spellcheck="false">${m.mine ? "" : `<small>Learned ${esc(bDay(m.day))}</small>`}</span>`,
        },
      ),
    ),
    `<div class="ln addln" data-k="new"><input class="fld" data-newmem placeholder="Something to remember" aria-label="Add to memory" value=""></div>`,
  ]);
const bRout = (x) => {
  const l = bRoutines(x);
  return l.length
    ? sec(
        "",
        l.map((r) =>
          ln(r.name || "Untitled", `${schedOf(r)}${r.on ? "" : ", off"}`, `<span class="pchev">${ic("chevron-right", 14)}</span>`, {
            go: `data-act="botRoutine" data-id="${esc(r.id)}"`,
            lead: thing("routine", 20),
            k: r.id,
          }),
        ),
      )
    : none(thing("routine", 22), "No routines yet", "", press("botNewRoutine", "New routine", "plus"));
};
/* Whose it is in the first column, its face and the ones to choose from; what it does on the sheet. */
function botDialog(win) {
  if (!U.botId && !U.botNew) ACT.newBot(); // a link straight to ?page=ws-bot
  const x = botOf();
  if (!x) {
    U.page = null;
    return draw();
  }
  if (U.page !== "ws-bot") U.page = "ws-bot";
  U.botHand ??= deal(x.face);
  win.setAttribute("aria-label", U.botId ? `${x.name || "Bot"} settings` : "New bot");
  win.dataset.of = "bot";
  const p = U.botId ? (BNAV.some(([k]) => k === U.botTab) ? U.botTab : "general") : "new",
    side = idPane(face({ ...x, what: "" }, 88), x.name, "New bot", bhand(x)),
    foot = U.botId
      ? ""
      : `${U.botBad ? `<small class="berr" role="alert">${esc(U.botBad)}</small>` : ""}${bt(`data-act="makeBot" ${U.botMaking ? 'disabled aria-busy="true"' : x.name.trim() ? "" : "disabled"}`, `<span class="bl">Create bot</span>${U.botMaking ? spin : ""}`, { k: "main", c: "bmake" })}`;
  put($("nav", win), side + (U.botId ? BNAV.map(([k, i, n]) => rowOf(`data-act="botTab" data-btab="${k}"`, ic(i), n, { on: p === k })).join("") : ""), "bn");
  const [h, body, right = ""] = {
    new: () => ["New bot", bWho(x) + bHow(x) + bMem(x, "Memory")],
    general: () => ["General", bWho(x) + bHow(x)],
    memory: () => ["Memory", bMem(x, "")],
    routines: () => ["Routines", bRout(x), bRoutines(x).length ? press("botNewRoutine", "New routine", "plus") : ""],
  }[p]();
  put($(".pane", win), pageFixed(h, body, { right: `${right}${btn("shutDialog", "x", "Close")}`, foot }), "b" + (U.botId ?? "new") + p);
}
const botFirst = () => {
  const n = $('#dialog .win [data-box="bot.name"]');
  if (U.botId) $("#dialog .win")?.focus({ preventScroll: true });
  else n?.focus({ preventScroll: true });
};
/* A memory you change is kept as you type; an empty one is forgotten when you leave it. */
const memAt = (i) => botOf()?.mem[i];
document.addEventListener(
  "input",
  (e) => {
    const t = e.target,
      m = /^mem\.(\d+)$/.exec(t.dataset?.box ?? "");
    if (!m) return;
    e.stopImmediatePropagation();
    const y = memAt(+m[1]);
    if (y) {
      y.t = t.value;
      y.mine = true;
    }
  },
  true,
);
document.addEventListener(
  "focusout",
  (e) => {
    const t = e.target;
    if (/^mem\./.test(t.dataset?.box ?? "") && !t.value.trim()) {
      const x = botOf();
      if (x) x.mem = x.mem.filter((y) => y.t.trim());
      later(0, draw);
    }
    /* A bot that exists keeps its name: leaving it empty puts the old one back. */
    if (t.dataset?.box === "bot.name" && U.botId && !t.value.trim()) {
      botOf().name = U.botWas;
      later(0, draw);
    }
  },
  true,
);
document.addEventListener(
  "keydown",
  (e) => {
    const t = e.target;
    if (!t.closest?.('#dialog .win[data-of="bot"]')) return;
    if (t.matches("[data-newmem]") && e.key === "Enter" && t.value.trim()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      botOf().mem.push({ id: "m" + uid(), t: t.value.trim(), mine: true });
      t.value = "";
      draw();
      later(0, () => $("#dialog [data-newmem]")?.focus());
    } else if (!U.botId && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      ACT.makeBot();
      draw();
    }
  },
  true,
);
Object.assign(ACT, {
  newBot() {
    const f = FACE_IDS[Math.floor(Math.random() * FACE_IDS.length)];
    U.page = "ws-bot";
    U.botId = null;
    U.botNew ??= { name: "", face: f, about: "", model: FIRST.claude, effort: "High", access: "auto", notify: true, mem: [] };
    U.botHand = deal(U.botNew.face);
    U.botBad = "";
    U.botMaking = false;
  },
  editBot(id, b) {
    U.botId = b?.dataset?.bot ?? id;
    const x = botOf();
    if (!x) return;
    U.page = "ws-bot";
    U.botWas = x.name;
    U.botTab = "general";
    U.botHand = deal(x.face);
  },
  botTab(q, b) {
    U.botTab = b.dataset.btab;
  },
  botFace(q, b) {
    botOf().face = +b.dataset.f;
  },
  botDeal() {
    U.botHand = deal(botOf().face);
  },
  keepMem(q, b) {
    const y = botOf().mem.find((m) => m.id === b.dataset.id);
    if (y) y.mine = true;
    later(0, () => $(`#dialog [data-k="${b.dataset.id}"] input`)?.focus());
  },
  unmem(q, b) {
    const x = botOf();
    x.mem = x.mem.filter((m) => m.id !== b.dataset.id);
    later(0, () => $("#dialog [data-newmem]")?.focus());
  },
  makeBot() {
    const x = U.botNew;
    if (!x || U.botMaking) return;
    const n = x.name.trim();
    if (!n) return; // as its button
    if (bag(U.ws).bots.some((b) => b.name.toLowerCase() === n.toLowerCase())) {
      U.botBad = `${n} is taken`;
      later(0, () => $('#dialog [data-box="bot.name"]')?.select());
      return;
    }
    U.botMaking = true;
    later(600, () => {
      const y = { ...x, kind: "bot", id: "b:" + n + (bAll().some((b) => b.id === "b:" + n) ? uid() : ""), name: n, what: "", line: "", age: "now", msgs: [] };
      bag(U.ws).bots.unshift(y);
      U.botMaking = false;
      U.botNew = null;
      U.botId = null;
      U.page = null;
      show(it(y.id));
      draw();
    });
  },
  botRoutine(q, b) {
    ACT.shutDialog();
    goPlace("routines");
    U.sel["routines" + U.ws] = b.dataset.id;
  },
  botNewRoutine() {
    const n = botOf().name;
    ACT.shutDialog();
    ACT.routine();
    if (U.fresh) U.fresh.bot = n;
  },
});
