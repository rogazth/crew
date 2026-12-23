// PROTOTYPE, throwaway. State: the knobs of the prototype (S), the person's session (U), and what a tab holds.
const NAMES = { A: "Flat", B: "Floating", C: "Inset", D: "Island" },
  STYLES = { solid: "Default", frosted: "Frosted", liquid: "Liquid", grain: "Grain" },
  FACED = { B: 1, D: 1 },
  STATES = { usual: "A usual day", busy: "A lot going on", new: "Just starting", stress: "Hostile data" };
const BGS = { silk: "Silk", dunes: "Dunes", plain: "Plain", picture: "Your picture" };
const qs = new URLSearchParams(location.search),
  pick = (k, o, d) => (qs.get(k) in o ? qs.get(k) : d),
  dark = matchMedia("(prefers-color-scheme: dark)"),
  calm = matchMedia("(prefers-reduced-motion: reduce)");
const S = {
  v: pick("layout", NAMES, "C"),
  style: pick("style", STYLES, "solid"),
  state: pick("state", STATES, "usual"),
  theme: qs.get("theme") ?? (dark.matches ? "dark" : "light"),
  bg: BGS[qs.get("bg")] && qs.get("bg") !== "picture" ? qs.get("bg") : null,
  bots: qs.get("bots"),
  narrow: qs.get("narrow") === "1",
  photo: "",
};
const crowded = () => S.state === "busy" || S.state === "stress";
const say = { ask: "Waiting for you", new: "New", work: "Working", stop: "Stopped" };
const faced = () => (S.bots ? S.bots === "faces" : !!FACED[S.v]),
  bg = () => S.bg ?? (S.style === "liquid" ? "dunes" : "silk");
let D, U, FILES;
/* What a chat has running beside it: subagents at work and processes left on. */
/* A subagent's w: "work" (default), "ask" waits for you, "stop" failed, "done" handed its result back. */
const RUNS = () => ({
  "b:Personal": {
    helpers: crowded()
      ? [
          { name: S.state === "stress" ? "Compare every hotel near Alfama with a terrace, breakfast and late check-out 🏨" : "Compare hotels in Alfama", by: "claude" },
          { name: S.state === "stress" ? "空港からホテルまでの行き方を調べる" : "Find a table for Friday", by: "codex", w: "ask" },
          { name: "Check the train to Sintra", by: "opencode", w: "stop" },
          { name: "Convert the budget to euros", by: "grok", w: "done" },
        ]
      : [],
    procs: S.state === "stress" ? ["Price watch for every flight from Lisbon to São Paulo and back", "Image export"] : ["Price watch"],
  },
  "b:Manager": {
    helpers: [
      { name: "Draft the launch post", by: "claude" },
      { name: "Check last month's numbers", by: "codex" },
    ],
    procs: ["Preview site"],
  },
  "s:Redesign the app layout": {
    helpers: [
      { name: "Quiet direction", by: "claude" },
      { name: "Dense direction", by: "claude", w: "ask" },
      { name: "Collect references", by: "grok", w: "stop" },
    ],
    procs: ["Preview site", "Image export"],
  },
  "s:Summarize this week's email": { helpers: [{ name: "Read the newsletters", by: "codex" }], procs: [] },
});
/* A tab is a conversation (by id), a new one, or, on the right, a piece of work. */
let nth = 0;
const uid = () => ++nth;
const it = (id) => ({ k: "item", key: id, id }),
  blank = () => ({ k: "new", key: "new:" + uid() }),
  tool = () => ({ k: "tab", n: "New tab", key: "t:" + uid() });
const file = (n) => ({ k: "file", n, key: "f:" + n }),
  page = (n = "Flights to Lisbon", u = "flights.example.com") => ({ k: "page", n, u, key: "p:" + u }),
  files = () => ({ k: "files", n: "Files", key: "files" }),
  shell = (n = "Terminal", out) => ({ k: "terminal", n, out, key: out ? "out:" + n : "term" + uid(), lines: [] });
const PLACES = {
  chats: ["message-circle", "Chats"],
  library: ["library", "Library"],
  routines: ["routines", "Routines"],
  services: ["layers", "Services"],
};
function load() {
  const d = DATA[S.state],
    ws = d.spaces[1].id;
  D = {
    spaces: d.spaces,
    by: { [ws]: { bots: d.bots.map((x) => ({ ...x })), sessions: d.sessions.map((x) => ({ ...x })) } },
  };
  FILES = S.state === "new" ? {} : CONTENT.files();
  if (S.state === "stress") Object.assign(FILES, CONTENT.more());
  if (S.state === "stress") D.by[ws].bots.forEach((x) => x.id === "b:Personal" && !x.msgs && (x.msgs = CONTENT.trip()));
  U = {
    ws,
    side: true,
    peek: "no",
    panel: S.state !== "new",
    pw: 400,
    pop: null,
    page: null,
    q: "",
    at: 0,
    place: "chats",
    lib: "",
    sel: {},
    runs: RUNS(),
    scroll: {},
    tabs: {},
    tools: {},
    drafts: {},
    atts: {},
    picks: {},
    update: S.state !== "new",
    access: "auto",
    folder: "Lisbon",
    machine: "This Mac",
    apps: { Gmail: true, Calendar: true, Maps: true, Drive: false },
  };
  if (S.state === "new") D.by[d.spaces[0].id] = { bots: [], sessions: [] };
  if (!d.sessions.length) {
    U.tabs[ws] = { l: [blank()], at: 0 };
    return;
  }
  const p = (id) => it("s:" + id),
    l = [
      { ...it("b:Manager"), pin: true },
      p("Approve the release notes"),
      it("b:Personal"),
      p("Summarize this week's email"),
    ];
  if (crowded())
    l.push(
      p("Send the contract to the Lisbon office before the deadline on Friday"),
      it("b:Bookkeeper"),
      p("Compare insurance quotes"),
      p("Fix the checkout test"),
      p("Payments migration"),
      p("Rewrite the FAQ"),
    );
  U.tabs[ws] = { l, at: 2 };
  U.tools["b:Personal"] = {
    l: [
      file("Itinerary.md"),
      page(),
      file("Budget.xlsx"),
      ...(crowded() ? [file("Alfama walk.svg"), files(), shell()] : []),
    ],
    at: 0,
  };
}
const bag = (w) => (D.by[w] ??= DATA.small(D.spaces.findIndex((x) => x.id === w), D.spaces.find((x) => x.id === w))),
  space = () => D.spaces.find((w) => w.id === U.ws);
const items = () => [...bag(U.ws).bots, ...bag(U.ws).sessions],
  item = (id) => items().find((x) => x.id === id);
const T = () =>
    (U.tabs[U.ws] ??= { l: [items()[0] ? it((bag(U.ws).sessions[0] ?? bag(U.ws).bots[0]).id) : blank()], at: 0 }),
  cur = () => T().l[T().at],
  who = () => (cur().id ? item(cur().id) : null);
const inLib = () => U.place === "library",
  tools = () => (U.tools[inLib() ? "library:" + U.ws : (cur().id ?? cur().key)] ??= { l: [tool()], at: 0 });
const wants = (x) => x.what === "ask" || x.what === "new" || x.what === "stop",
  rank = { ask: 0, stop: 1, new: 2 };
const seen = () => {
  const x = who();
  if (x?.what === "new") x.what = "";
};
const prefs = () => !!U.page && !U.page.startsWith("ws-"),
  dlg = () => !!U.page && !prefs();
function show(t, swap) {
  if (prefs()) U.page = null;
  U.place = "chats";
  const s = T(),
    i = s.l.findIndex((x) => x.key === t.key);
  if (i >= 0) s.at = i;
  else if (swap || cur().k === "new") s.l[s.at] = t;
  else {
    s.l.push(t);
    s.at = s.l.length - 1;
  }
  seen();
}
/* On the right nothing opens twice, and what is only being looked at gives its seat to the next thing. */
function open(t, o = {}) {
  const s = tools(),
    i = s.l.findIndex((x) => x.key === t.key);
  if (!o.quiet) {
    const thinWin = $("#win").clientWidth < 1080;
    if (thinWin) U.over = true;
    if (inLib()) U.libOpen = true;
    else if (!thinWin) U.panel = true;
  }
  if (i >= 0) {
    if (!o.quiet) s.at = i;
    return;
  }
  const seat = s.l[s.at]?.k === "tab" && !o.quiet ? s.at : s.l.findIndex((x) => x.look);
  if (o.look) t.look = true;
  if (seat >= 0) s.l[seat] = t;
  else s.l.push(t);
  if (!o.quiet) s.at = s.l.indexOf(t);
}
/* The last tab left is always an empty one, and that one has nothing to close. */
const lone = (s) => s.l.length === 1 && ["tab", "new"].includes(s.l[0].k);
function drop(s, i, empty) {
  if (lone(s)) return;
  s.l.splice(i, 1);
  if (!s.l.length) s.l.push(empty());
  s.at = Math.max(0, Math.min(i < s.at ? s.at - 1 : s.at, s.l.length - 1));
}
function go(ws) {
  if (ws !== U.ws) {
    U.ws = ws;
    U.allBots = U.allSessions = false;
    T();
    seen();
  }
}
const later = (ms, f) => {
  const u = U;
  setTimeout(() => u === U && f(), ms);
};
/* What a workspace keeps: its folders, rules, routines and services. */
const STRESS = {
  folders: [
    "~/Developer/crew/packages/applications/desktop/renderer/components/a-very-deeply-nested-folder-name",
    "~/Documents/週次レポート/2026年第4四半期",
    "~/Pictures/🚀 Launch plan/final_exports_v7_REALLY_final",
    "/Volumes/External Disk With A Long Name/Backups/2026-12-23",
  ],
  routines: [
    ["Weekly report draft and sharing with every stakeholder on the list", "週次レポートの下書きと関係者への共有", "Customer support night shift", "Every weekday except public holidays", "08:00", 1, [["Today", 1, "Draft shared with 14 people, 3 of them asked for the appendix with the regional numbers broken down by month and by office"], ["Yesterday", 1, "Draft shared with 14 people"], ["Friday", 1, "Nothing new this week"]]],
    ["🧾 Receipts 2026: sort, rename and file everything the bookkeeper finds", "Sort the receipts folder, rename each file with the date and vendor, and write one line for anything that looks wrong or that I have to look at myself.", "Bookkeeper", "Every day", "23:45", 1, [["Yesterday", 1, "Filed 23 receipts, 2 look wrong"], ["Sunday", 0, "Could not read 4 scanned PDFs"]]],
    ["Failed on purpose: the nightly export to the external disk that is never connected", "Export everything to /Volumes/External Disk With A Long Name/Backups and tell me if the disk is not connected.", "Home server", "Every day", "02:00", 1, [["Today", 0, "The disk is not connected"], ["Yesterday", 0, "The disk is not connected"], ["Sunday", 0, "The disk is not connected"]]],
    ["Gardener", "Check the forecast.", "Gardener", "Mondays", "06:00", 0, []],
    ["Q", "x", "Scribe", "Sundays", "18:30", 1, [["Sunday", 1, "x"]]],
    ["Price watch for flights Lisbon ⇄ São Paulo ⇄ 東京 across all airlines and dates", "Look at https://flights.example.com/search?from=LIS&to=GRU&to2=HND&dates=2027-03-01..2027-03-31&flex=3&bags=1&stops=0..2&sort=price&currency=EUR and write when it drops below 600.", "Personal", "Every 3 hours", "00:00", 1, [["Today", 1, "Cheapest is 742 EUR, no drop yet"], ["Yesterday", 1, "東京 dropped to 589 EUR on March 12"]]],
    ["Translate the onboarding emails", "Translate new onboarding emails into Portuguese, French and Japanese.", "Translator", "Fridays", "16:00", 0, [["Friday", 1, "Translated 2 emails into 3 languages"]]],
    ["Monthly numbers for the board, including the appendix and the long footnotes", "Collect the numbers and write the page.", "Research", "First of the month", "07:15", 1, [["Dec 1", 1, "Page written, 12 numbers changed"], ["Nov 1", 1, "Page written, 4 numbers changed"], ["Oct 1", 0, "The sales sheet was locked"]]],
  ].map((x, i) => ({ id: "xr" + i, name: x[0], prompt: x[1], bot: x[2], days: x[3], at: x[4], on: !!x[5], runs: x[6] })),
  services: [
    ["Preview site for the marketing team's very long staging environment", "npm run dev -- --host 0.0.0.0 --port 3000 --open --config ./configs/vite.staging.long-name.config.ts --mode staging", "~/Developer/crew/packages/applications/desktop/renderer", 1, "Ready on http://localhost:3000/the/very/long/path/that/never/ends/and/never/wraps/anywhere/at/all\nCompiled in 214 ms"],
    ["🚀 Launch API", "docker compose up api db cache", "~/Developer/launch", 1, "api  | listening on :8080\ndb   | ready"],
    ["クラッシュしたワーカー (crashed worker)", "node ./worker.js --queue=everything", "~/Developer/worker", 0, "Error: ECONNREFUSED 127.0.0.1:5432 at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1555:16)\nProcess exited with code 1"],
    ["Db", "pg_ctl start", "~/db", 1, "ok"],
    ["Photo sync for the external disk, the family NAS and the cloud backup", "./sync.sh --watch --all", "~/Pictures/🚀 Launch plan", 1, "Watching 3 folders\n412 photos up to date"],
    ["Docs", "mkdocs serve", "~/Developer/docs", 1, "Serving on http://127.0.0.1:8000/"],
  ].map((x, i) => ({ id: "xs" + i, name: x[0], command: x[1], folder: x[2], up: !!x[3], bad: !x[3], out: x[4] })),
};
const STORE = {},
  home = () =>
    (STORE[S.state + U.ws] ??= (() => {
      const w = space(),
        rich = w.name === "Crew" && S.state !== "new";
      return {
        about: "",
        folders: w.home ? [] : S.state === "stress" ? STRESS.folders : [`~/Developer/${w.name.toLowerCase().replace(/\s+/g, "-")}`],
        rules: [
          "Ask me before spending any money.",
          "Keep replies short and friendly.",
          "Never share my address or phone number.",
        ],
        routines: rich
          ? [
              ...(S.state === "stress" ? STRESS.routines : []),
              {
                id: "r1",
                name: "Morning summary",
                prompt: "Read what came in overnight and tell me what needs an answer today.",
                bot: "Personal",
                days: "Weekdays",
                at: "08:00",
                on: true,
                runs: [
                  ["Today", 1, "3 emails need an answer"],
                  ["Yesterday", 1, "Nothing needs you today"],
                  ["Friday", 0, "Could not open the inbox"],
                ],
              },
              {
                id: "r2",
                name: "Backup check",
                prompt: "Check that last night's backup finished. Write to me only if it did not.",
                bot: "Home server",
                days: "Every day",
                at: "23:00",
                on: true,
                runs: [
                  ["Yesterday", 1, "The backup finished"],
                  ["Sunday", 1, "The backup finished, 2 files skipped"],
                ],
              },
              {
                id: "r3",
                name: "Weekly notes",
                prompt: "Write one page with what we did this week.",
                bot: "Research",
                days: "Mondays",
                at: "09:00",
                on: false,
                runs: [],
              },
            ]
          : [],
        services: rich
          ? [
              ...(S.state === "stress" ? STRESS.services : []),
              {
                id: "s1",
                name: "Preview site",
                command: "npm run dev",
                folder: "~/Developer/crew",
                up: true,
                out: "Ready on http://localhost:3000\nCompiled in 214 ms",
              },
              {
                id: "s2",
                name: "Photo sync",
                command: "./sync.sh --watch",
                folder: "~/Developer/crew/photos",
                up: !crowded(),
                bad: crowded(),
                out:
                  crowded()
                    ? "Watching 3 folders\nStopped, the disk is not connected"
                    : "Watching 3 folders\n412 photos up to date",
              },
            ]
          : [],
      };
    })());
const chosen = () => {
  const l = home()[U.place] ?? [],
    id = U.sel[U.place + U.ws];
  return l.find((x) => x.id === id) ?? (id === "new" && U.fresh?.of === U.place + U.ws ? U.fresh : null);
};
/* Files say who changed them. */
const fileBy = (f) => items().find((x) => x.id === f.by),
  changed = (f) => (f.blocks ? f.blocks.filter((b) => b.was !== undefined).length : Object.keys(f.was ?? {}).length);
/* What is left of each plan: now (its five hours) and the week. The mark is where an even pace would be. */
const plans = () => {
  const b = crowded(),
    big = S.state === "stress";
  return [
    {
      by: "claude",
      name: "Claude",
      plan: "Max",
      who: "work",
      now: b ? [8, 42, "6 pm", "Runs out around 4 pm"] : [62, 48, "6 pm"],
      week: [83, 71, "Mon"],
      ...(big ? { plan: "Max 20x for teams with an extremely long plan name", name: "Claude with a very long account name", now: [1, 42, "6 pm on Thursday 31 December", "Used 1,234,567,890,123 tokens, runs out around 4 pm"] } : {}),
    },
    { by: "codex", name: "Codex", plan: "Plus", now: [34, 58, "9 pm", "Runs out around 7 pm"], week: [55, 52, "Thu"] },
    ...(b ? [{ by: "grok", name: "Grok", plan: "SuperGrok", now: [91, 80, "8 pm"], week: [77, 60, "Sun"] }] : []),
  ]
    .map((p) => (S.state === "new" ? { ...p, now: [100, 0, p.now[2]], week: [100, 0, p.week[2]] } : p)) /* Just starting: nothing used yet, all of it left. */
    .map((p) => (qs.get("sys") === "quota" && p.by === "claude" ? { ...p, now: [0, p.now[1], p.now[2], "Ran out at 2 pm"] } : p)); /* ?sys=quota: Claude is out until it resets */
};
