// PROTOTYPE, throwaway. The app's settings: the sidebar turns into its sections, the pages draw in the center.
// A page can hold pages under it, named "connectors/gmail": the arrow beside the title and Escape go back up.
// What settings hold lives in PX(), one for each state of the prototype; a control names it as "x.<path>".
const PREFS = [
  [
    ["general", "sliders-horizontal", "General"],
    ["notifications", "bell", "Notifications"],
    ["shortcuts", "keyboard", "Shortcuts"],
    ["browser", "globe", "Browser"],
  ],
  [
    ["agents", "bot", "Agents"],
    ["connectors", "plug", "Connectors"],
    ["machines", "server", "Machines"],
    ["usage", "gauge", "Usage"],
  ],
  [["about", "info", "About"]],
];
/* Settings' own moment: what is being recorded, confirmed, renamed or waited on. Cleared when Settings closes. */
let Q = {};
const base = () => (U.page ?? "").split("/")[0],
  sub = () => (U.page ?? "").split("/").slice(1).join("/");
/* What settings hold */
const PX_ = {},
  PX = () => macSync(PX_[S.state] ??= seedPX(S.state));
/* This Mac runs the version About shows; a machine behind it is offered that version */
const macSync = (x) => {
  const v = crewVer();
  for (const m of x.machines) {
    if (m.id === "m1") m.v = v;
    else if (m.next && m.next < v) m.next = v;
  }
  return x;
};
const at_ = (path) => {
  const p = path.split(".");
  let o = PX();
  while (p.length > 1) o = o[p.shift()];
  return [o, p[0]];
};
/* A key for a control, made the first time it is drawn: "x.term.size" reads and writes PX().term.size. */
const xk = (path, opts) => {
  const k = "x." + path;
  back[k] ??= [
    () => {
      const [o, n] = at_(path);
      return o?.[n];
    },
    (v) => {
      const [o, n] = at_(path);
      o[n] = typeof o[n] === "number" ? +v : v;
    },
  ];
  if (opts) OPTS[k] ??= opts;
  return k;
};
let nid = 0;
const nextId = () => "n" + ++nid;
const EVENTS = [
  ["ask", "A bot needs an answer"],
  ["allow", "A bot needs your permission"],
  ["done", "A bot finishes"],
  ["fail", "A bot runs into a problem"],
  ["crash", "A service stops by itself"],
  ["bell", "The terminal rings"],
  ["link", "A machine connects or drops"],
];
const KEYS = [
  ["Tabs", [["New tab", "⌘T"], ["Close tab", "⌘W"], ["Reopen closed tab", "⇧⌘T"], ["Next tab", "⌃Tab"], ["Previous tab", "⌃⇧Tab"]]],
  ["Workspaces", [["New workspace", "⇧⌘N"], ["Switch workspace", "⌘O"], ["Go home", "⇧⌘H"], ["Next workspace", "⌥⌘↓"], ["Previous workspace", "⌥⌘↑"]]],
  ["Bots and sessions", [["New session", "⌘N"], ["New bot", "⌥⌘N"], ["Routines", "⇧⌘R"], ["Stop what is running", "⌘."]]],
  ["Find", [["Search", "⌘K"], ["Go to file", "⌘P"], ["Search in files", "⇧⌘F"], ["Find here", "⌘F"]]],
  ["View", [["Show or hide the sidebar", "⌘B"], ["Show or hide the right side", "⌘J"], ["Larger", "⌘+"], ["Smaller", "⌘-"], ["Actual size", "⌘0"]]],
  ["App", [["Settings", "⌘,"], ["Services", "⇧⌘S"], ["Browser history", "⌘Y"]]],
];
const TOOLS = {
  gmail: [["Search mail", "Read a thread", "List labels"], ["Send mail", "Save a draft", "Label or archive", "Move to trash"]],
  calendar: [["List events", "Find free time"], ["Create an event", "Change an event", "Delete an event"]],
  drive: [["Search files", "Read a file", "Download a file"], ["Upload a file", "Move or rename", "Share a file"]],
  github: [["Read code", "Search issues", "Read a pull request"], ["Open an issue", "Comment", "Open a pull request", "Merge"]],
  linear: [["Search issues", "Read a project"], ["Create an issue", "Change an issue"]],
  any: [["Search", "Read"], ["Create", "Change", "Delete"]],
};
const CATALOG = [
  ["gmail", "Gmail", 1],
  ["calendar", "Calendar", 1],
  ["drive", "Drive", 1],
  ["docs", "Docs", 1],
  ["sheets", "Sheets", 1],
  ["maps", "Maps", 1],
  ["notion", "Notion"],
  ["linear", "Linear"],
  ["github", "GitHub"],
  ["atlassian", "Atlassian"],
  ["sentry", "Sentry"],
  ["figma", "Figma"],
  ["stripe", "Stripe"],
  ["supabase", "Supabase"],
  ["vercel", "Vercel"],
  ["cloudflare", "Cloudflare"],
  ["gitlab", "GitLab"],
  ["neon", "Neon"],
  ["airtable", "Airtable"],
  ["monday", "Monday"],
  ["canva", "Canva"],
  ["webflow", "Webflow"],
  ["zapier", "Zapier"],
  ["paypal", "PayPal"],
  ["huggingface", "HuggingFace"],
  ["wix", "Wix"],
].map(([id, n, google]) => ({ id, n, google: !!google }));
const NEWS = [
  ["0.43", ["Pick the machine a session starts on", "Bots on different machines can write to each other", "Workspaces open faster"]],
  ["0.42", ["Make a workspace from a GitHub repository", "Routines no longer run twice after a restart"]],
  ["0.41", ["The browser remembers what you allowed", "Long file names wrap in the panel"]],
];
const LICENSES = [
  ["Electron", "MIT"],
  ["Chromium", "BSD-3-Clause"],
  ["React", "MIT"],
  ["xterm.js", "MIT"],
  ["Lucide", "ISC"],
  ["DiceBear", "MIT"],
  ["Inter", "OFL-1.1"],
  ["SQLite", "Public domain"],
];
const wave = (n, at, by, s) =>
  Array.from({ length: n }, (_, i) => Math.max(2, Math.min(98, at + Math.sin((i + s) * 0.9) * by + Math.sin((i + s) * 2.3) * by * 0.5)));
function seedPX(st) {
  const none = st === "new",
    busy = st === "busy" || st === "stress",
    big = st === "stress",
    tools = (id) => (TOOLS[id] ?? TOOLS.any).map((l) => l.map((n) => ({ n, on: true }))),
    acct = (n, ws = "all", bad) => ({ id: nextId(), n, ws, bad }),
    conn = (id, l) => ({ ...CATALOG.find((c) => c.id === id), accounts: l, tools: tools(id) }),
    mac = (id, n, ico, o) => ({ id, n, ico, v: "0.42", up: true, ws: [], by: ["claude"], run: 0, cpu: wave(32, 30, 12, id.length), ram: wave(32, 60, 5, n.length), of: 32, ...o });
  return {
    login: true,
    links: true,
    quiet: "After a month",
    size: "Default",
    term: { font: "SF Mono", size: "13", line: "Normal", lig: true },
    all: true,
    toasts: true,
    volume: 60,
    dock: true,
    ev: Object.fromEntries(EVENTS.map(([k], i) => [k, { on: i < 5, sound: ["Bubble", "Bubble", "Pop", "Thud", "Thud", "None", "None"][i] }])),
    keys: {},
    keyq: "",
    engine: "Google",
    access: "Ask first",
    sites: none
      ? []
      : [
          { n: "meet.example.com", p: { Camera: "Allow", Microphone: "Allow", Notifications: "Block" } },
          { n: "maps.example.com", p: { Location: "Allow" } },
          { n: "design.example.com", p: { Notifications: "Ask", Clipboard: "Allow" } },
          ...(big
            ? [
                { n: "a-very-long-subdomain-for-testing.staging.internal-tools.example.com", p: { Camera: "Ask", Microphone: "Ask", Location: "Block", Notifications: "Allow", Clipboard: "Allow" } },
                { n: "日本語のサイト.example.jp", p: { Notifications: "Allow" } },
              ]
            : []),
        ],
    model: "Opus 5.5",
    effort: "High",
    perm: "auto",
    on: "This Mac",
    fill: "300k tokens",
    agents: [
      {
        by: "claude",
        n: "Claude",
        v: "2.1.4",
        next: none ? "" : "2.2.0",
        accounts: none
          ? []
          : [
              { id: "aw", n: "ana@fieldnotes.example", plan: "Max", first: true },
              { id: "ap", n: big ? "ana.with.a.very.long.address.for.personal.things@mail.example" : "ana@mail.example", plan: "Pro" },
            ],
      },
      { by: "codex", n: "Codex", v: "0.98.1", accounts: none ? [] : [{ id: "ac", n: "ana@fieldnotes.example", plan: "Plus", first: true }] },
      ...(none ? [] : [{ by: "grok", n: "Grok", v: "1.4.0", accounts: busy ? [{ id: "ag", n: "ana@mail.example", plan: "SuperGrok", first: true }] : [] }]),
    ],
    conns: none
      ? []
      : [
          conn("linear", [acct("ana@fieldnotes.example", "all", true)]),
          conn("gmail", [acct("ana@fieldnotes.example"), acct("ana@mail.example", ["w:Home"])]),
          conn("calendar", [acct("ana@fieldnotes.example")]),
          conn("github", [acct("ana")]),
          conn("drive", [acct("ana@fieldnotes.example", ["w:Crew", "w:Notes"])]),
          ...(big
            ? [
                ...["notion", "figma", "stripe", "supabase", "vercel", "sentry", "atlassian", "airtable", "docs", "sheets"].map((id) => conn(id, [acct("ana@fieldnotes.example")])),
                conn("cloudflare", [acct("ana.with.a.very.long.address.for.the.infrastructure.team@fieldnotes.example", ["w:🚀 Launch plan 2027 for the whole company, every team and every region", "w:日本 旅行", "w:Taxes"])]),
                { id: "own1", n: "Our internal knowledge base with a very long connector name", own: "https://mcp.knowledge.internal.example.com/mcp", down: true, accounts: [acct("ana")], tools: tools("any") },
                { id: "own2", n: "社内ドキュメント検索", own: "https://mcp.docs.example.jp/mcp", accounts: [acct("ana", "all", true)], tools: tools("any") },
              ]
            : []),
        ],
    theirs: none
      ? []
      : [
          { n: "playwright", by: ["claude", "codex"], on: true },
          { n: "postgres", by: ["claude"], on: true },
          { n: "shadcn", by: ["codex"], on: false },
          ...(big ? [{ n: "a-community-server-with-a-really-long-package-name-from-the-registry", by: ["claude", "codex", "grok"], on: true }] : []),
        ],
    keeper: "m1",
    tail: !none,
    machines: [
      mac("m1", "This Mac", "laptop", { by: ["claude", "codex", ...(none ? [] : ["grok"])], ws: ["w:Home", "w:Crew", "w:Furry", "w:Notes"], run: none ? 0 : 3, cpu: wave(32, 22, 11, 1), ram: wave(32, 61, 4, 5) }),
      ...(none
        ? []
        : [
            mac("m2", "Studio", "monitor", { v: "0.41", next: "0.42", by: ["claude", "codex"], ws: ["w:Crew", "w:Cuddles"], run: 1, cpu: wave(32, 48, 20, 9), ram: wave(32, 74, 6, 2), of: 64 }),
            mac("m3", "Attic server", "server", { up: false, seen: "3 days ago", ws: ["w:House"] }),
          ]),
      ...(big
        ? [
            mac("m4", "The build machine under the desk in the second floor office", "server", { by: ["claude", "codex", "grok"], ws: ["w:Storefront API", "w:Docs site", "w:Blog"], run: 6 }),
            mac("m5", "スタジオのMac mini", "monitor", { ws: ["w:日本 旅行"] }),
            mac("m6", "Raspberry Pi in the garage", "server", { up: false, state: "Needs Tailscale" }),
            mac("m7", "Work laptop", "laptop", { up: false, state: "Setup failed" }),
          ]
        : []),
    ],
    useOff: {},
    rings: { claude: true, codex: true, grok: busy },
    every: "Every 5 minutes",
    cu: { url: "", n: "" },
    rep: "",
    logs: true,
  };
}
/* Option lists */
Object.assign(back, {
  "look.theme": [() => (S.auto ? "auto" : S.theme), (v) => setTheme(v)],
  "look.layout": [() => S.v, (v) => (S.v = v)],
  "look.style": [
    () => S.style,
    (v) => {
      S.style = v;
      if (S.bg !== "picture") S.bg = null;
    },
  ],
  "look.bots": [() => (faced() ? "faces" : "list"), (v) => (S.bots = v)],
});
Object.assign(OPTS, {
  "look.theme": () => [
    ["auto", "System", "monitor"],
    ["light", "Light", "sun"],
    ["dark", "Dark", "moon"],
  ],
  "look.bots": () => [
    ["list", "List"],
    ["faces", "Faces"],
  ],
  "p.size": () => plain("Smaller", "Default", "Larger"),
});
const SOUNDS = () => plain("None", "Pop", "Bubble", "Thud", "Glass", "Chime");
const PERMS = () => [
  ["Allow", "Allow", "check"],
  ["Ask", "Ask", "circle-help"],
  ["Block", "Block", "ban"],
];
const SITE = { Camera: "camera", Microphone: "mic", Location: "map-pin", Notifications: "bell", Clipboard: "clipboard" };
/* Pieces of these pages */
const L = (t, s, ctl, o = {}) => ln(t, s, ctl, { ...o, c: `${o.c ?? ""} ${Q.lit && Q.lit === t ? "lit" : ""}` });
const dots = (of, label = "More") =>
  `<button type="button" class="sq" data-pop="pmenu" data-of="${esc(of)}" aria-haspopup="menu" aria-label="${esc(label)}" title="${esc(label)}" aria-expanded="${U.pop === "pmenu" && U.of === of}">${ic("ellipsis")}</button>`;
const quiet = (t) => `<span class="pmut">${t}</span>`;
const end = (...l) => `<span class="pend">${l.join("")}</span>`;
const pgo = (p) => `data-page="${esc(p)}"`;
const chev = `<span class="pchev">${ic("chevron-right", 14)}</span>`;
const upBtn = (to, label) => btn("up", "arrow-left", label, `data-to="${to}"`);
/* Asking before what can't come back: the row's control becomes Cancel and the red word. */
const sure = (id, word, act, x = "") =>
  Q.sure === id ? end(press("unsure", "Cancel", "", "", { sm: true }), press(act, word, "", `data-id="${esc(id)}" ${x}`, { sm: true, tone: "bad" })) : "";
/* Workspaces named by id */
const wsName = (id) => D.spaces.find((w) => w.id === id)?.name ?? id.slice(2);
const wsSay = (ws) => (ws === "all" ? "Every workspace" : ws.length === 1 ? wsName(ws[0]) : `${wsName(ws[0])} and ${ws.length - 1} more`);
/* Keys */
const pkeyOf = (n, d) => PX().keys[n] ?? d;
const KEYDEF = Object.fromEntries(KEYS.flatMap(([, l]) => l));
const capsOf = (c) => {
  const m = c.match(/^([⌃⌥⇧⌘]*)(.*)$/);
  return [...m[1], m[2]].filter(Boolean);
};
const caps = (c) => `<span class="caps">${capsOf(c).map((k) => `<kbd>${esc(k)}</kbd>`).join("")}</span>`;
const owner = (c, not) => Object.keys(KEYDEF).find((n) => n !== not && pkeyOf(n, KEYDEF[n]) === c);
const setKey = (n, c) => {
  if (c === KEYDEF[n]) delete PX().keys[n];
  else PX().keys[n] = c;
};
const NAMEKEY = { arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", enter: "↩", backspace: "⌫", delete: "⌦", tab: "Tab", " ": "Space", escape: "⎋" };
const comboOf = (e) => {
  const k = e.key.toLowerCase(),
    name = NAMEKEY[k] ?? (/^f\d+$/.test(k) ? k.toUpperCase() : e.code?.startsWith("Key") ? e.code.slice(3) : e.code?.startsWith("Digit") ? e.code.slice(5) : k.length === 1 ? k.toUpperCase() : null);
  if (!name) return null;
  const mods = (e.ctrlKey ? "⌃" : "") + (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "") + (e.metaKey ? "⌘" : "");
  return /[⌃⌥⌘]/.test(mods) || /^F\d+$/.test(name) ? mods + name : "";
};
/* The nav: the arrow out, a search over every page and line, then the pages. */
const index = () => {
  const out = [],
    keep = Q,
    page = U.page;
  Q = {};
  for (const [k, i, t] of PREFS.flat()) {
    out.push([t, k, i, t]);
    U.page = k;
    const h = PAGE[k]()[1];
    for (const m of h.matchAll(/<h2 class="hd" data-as="head">([^<]+)<\/h2>|<span class="t"><b>([^<]+)<\/b>/g)) {
      const n = (m[1] ?? m[2]).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&quot;/g, '"');
      if (!out.some((o) => o[0] === n && o[1] === k)) out.push([n, k, i, null]);
    }
  }
  Q = keep;
  U.page = page;
  return out;
};
const prefsNav = () => {
  const q = (Q.find ?? "").trim().toLowerCase(),
    hits = q
      ? index()
          .filter(([n]) => n.toLowerCase().includes(q))
          .map((h) => [...h, (h[3] ? 0 : 2) + (h[0].toLowerCase().startsWith(q) ? 0 : 1)])
          .sort((a, b) => a[4] - b[4])
          .slice(0, 14)
      : null;
  return (
    rowOf('data-act="leave"', ic("arrow-left"), "Settings", { c: "back" }) +
    `<div class="pfind">${findBox('data-box="x.find" data-navfind', "Search settings", Q.find ?? "")}</div>` +
    (hits
      ? `<div class="phits">${
          hits.length
            ? hits.map(([n, k, i, pg]) => rowOf(`data-act="hit" data-pg="${k}" data-n="${esc(n)}"`, ic(i), n, { end: pg ? "" : `<small>${esc(PREFS.flat().find((p) => p[0] === k)[2])}</small>` })).join("")
            : `<p class="pnone">Nothing found</p>`
        }</div>`
      : PREFS.map((g) => `<div>${g.map(([k, i, t]) => rowOf(`data-page="${k}"`, ic(i), t, { on: base() === k })).join("")}</div>`).join(""))
  );
};
back["x.find"] = [() => Q.find ?? "", (v) => (Q.find = v)];
/* A picture of the window in a layout and a theme: its column with bots, the chat, and the files beside it. */
const winShot = (v, th) => {
  const pane = (x, y, w, h, c, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${c}"/>`,
    ink = (x, y, w) => `<rect x="${x}" y="${y}" width="${w}" height="2.6" rx="1.3" class="k"/>`,
    [bg, l, m, r] = {
      A: [pane(0, 0, 104, 65, "s") + '<path d="M75.5 0v65" class="l"/>', pane(0, 0, 27, 65, "g"), "", ""],
      B: [pane(0, 0, 104, 65, "g"), pane(4, 4, 23, 57, "s", 4), "", pane(76, 4, 24, 57, "s", 4)],
      C: [pane(0, 0, 104, 65, "g"), "", pane(27, 4, 46, 57, "s", 4), pane(76, 4, 24, 57, "s", 4)],
      D: [pane(0, 0, 104, 65, "s"), pane(4, 4, 23, 57, "g", 4), "", pane(76, 4, 24, 57, "g", 4)],
    }[v],
    bots = bag(U.ws).bots.slice(0, 3);
  return `<svg class="wshot" data-th="${th}" viewBox="0 0 104 65" aria-hidden="true">${bg}${l}${m}${r}${[0, 1, 2]
    .map((i) => (bots[i] ? `<image href="${FACES[bots[i].face][0]}" x="7.5" y="${11 + i * 9}" width="6" height="6"/>` : "") + ink(bots[i] ? 15.5 : 8, 12.7 + i * 9, 8))
    .join("")}${pane(50, 11, 18, 8, "b", 4)}${ink(33, 26, 30)}${ink(33, 31.5, 34)}${ink(33, 37, 20)}${pane(33, 48, 35, 8, "b", 4)}${["#2f8df5", "#22a06b", "#e0559a"].map((c, i) => `<rect x="80" y="${11 + i * 9}" width="5" height="6" rx="1.4" fill="${c}"/>${ink(87.5, 12.7 + i * 9, 8)}`).join("")}</svg>`;
};
const themeShot = (v) => (v === "auto" ? winShot(S.v, "light") + winShot(S.v, "dark") : winShot(S.v, v));
const picRow = (t, k, l) => `<div class="ln ppics"><span class="t"><b>${t}</b></span>${picks(k, l)}</div>`;
/* The pages. Each gives [title, its body, {lead, right}]. */
const PAGE = {
  general: () => {
    const x = PX(),
      solid = S.style === "solid";
    return [
      "General",
      sec("", [
          picRow("Layout", "look.layout", Object.entries(NAMES).map(([v, n]) => [v, n, winShot(v, S.theme)])),
          picRow("Style", "look.style", Object.entries(STYLES).map(([v, n]) => [v, n, "<i></i>"])),
          /* Default draws no background, so the choice only shows in the styles that let it through */
          ...(solid ? [] : [L(
            "Background",
            "",
            end(
              `<span class="bgs">${Object.entries(BGS)
                .filter(([v]) => v !== "picture" || S.photo)
                .map(([v, n]) => `<button type="button" data-bgs="${v}" title="${v === "picture" ? "Your picture" : n}" aria-label="${v === "picture" ? "Your picture" : n}" aria-pressed="${bg() === v}" ${v === "picture" ? `style="background-image:url(${S.photo})"` : ""}></button>`)
                .join("")}</span>`,
              bt(`data-act="pic"`, S.photo ? "Other picture" : "Your picture", { sm: true, icon: "image" }),
            ),
          )]),
          picRow("Theme", "look.theme", OPTS["look.theme"]().map(([v, n]) => [v, n, themeShot(v)])),
          L("Bots", "", seg("look.bots")),
        ]) +
        sec("Start", [L("Open Crew when you log in", "", toggle(xk("login"), "Open Crew when you log in")), L("Open links inside Crew", "", toggle(xk("links"), "Open links inside Crew"))]) +
        sec("Chats", [
          L("Text size", "", seg(xk("size", () => plain("Smaller", "Default", "Larger")))),
          L("Delete chats nobody opens", "", pickOf(xk("quiet", () => plain("Never", "After a week", "After a month", "After 3 months")), "Delete chats nobody opens")),
        ]) +
        sec("Terminal", [
          L("Font", "", pickOf(xk("term.font", () => plain("SF Mono", "JetBrains Mono", "Menlo", "Fira Code", "Berkeley Mono")), "Font")),
          L("Size", "", pickOf(xk("term.size", () => ["11", "12", "13", "14", "15", "16"].map((v) => [v, v + " px"])), "Size")),
          L("Line height", "", seg(xk("term.line", () => plain("Tight", "Normal", "Loose")))),
          L("Ligatures", "", toggle(xk("term.lig"), "Ligatures")),
        ]),
    ];
  },
  notifications: () => {
    const x = PX(),
      off = !x.all;
    return [
      "Notifications",
      sec("", [L("Allow notifications", "", toggle(xk("all"), "Allow notifications")), L("Show them while Crew is in front", "", toggle(xk("toasts"), "Show them while Crew is in front", { a: off ? "disabled" : "" }), { off })]) +
        sec(
          "Tell me when",
          EVENTS.map(([k, n]) => {
            const e = x.ev[k],
              no = off || !e.on;
            return L(n, "", end(pickOf(xk(`ev.${k}.sound`, SOUNDS), "Sound for " + n).replace("<button", `<button ${no ? "disabled" : ""}`), toggle(xk(`ev.${k}.on`), n, { a: off ? "disabled" : "" })), { off: no });
          }),
        ) +
        sec("", [
          L("Volume", "", `<input type="range" data-box="${xk("volume")}" min="0" max="100" value="${x.volume}" style="--v:${x.volume}%" aria-label="Volume" ${off ? "disabled" : ""}>`, { off }),
          L("Number on the Dock icon", "", toggle(xk("dock"), "Number on the Dock icon")),
        ]),
      { right: press("test", "Send a test", "", off ? "disabled" : "") },
    ];
  },
  shortcuts: () => {
    const x = PX(),
      q = x.keyq.trim().toLowerCase(),
      changed = Object.keys(x.keys).length,
      body = KEYS.map(([g, l]) =>
        sec(
          g,
          l
            .filter(([n, d]) => !q || n.toLowerCase().includes(q) || pkeyOf(n, d).toLowerCase().includes(q))
            .map(([n, d]) => {
              const c = pkeyOf(n, d),
                rec = Q.rec === n,
                clash = Q.clash?.n === n;
              return L(
                n,
                "",
                clash
                  ? end(`<span class="pmut">${caps(Q.clash.c)} is used by ${esc(Q.clash.other)}</span>`, press("unsure", "Cancel", "", "", { sm: true }), press("take", "Use it here", "", "", { sm: true }))
                  : end(
                      c !== d && !rec ? btn("unkey", "undo-2", `Back to ${d}`, `data-id="${esc(n)}"`, 15) : "",
                      rec ? `<span class="caps" data-rec ${Q.err ? "data-err" : ""}>${Q.err ? "Add ⌘, ⌥ or ⌃" : "Press the keys"}</span>` : caps(c),
                    ),
                { go: clash ? "" : `data-act="rec" data-id="${esc(n)}"`, c: rec ? "prec" : "" },
              );
            }),
        ),
      ).join("");
    return [
      "Shortcuts",
      `<div class="ptool">${findBox(`data-box="${xk("keyq")}"`, "Search shortcuts", x.keyq)}</div>` + (body || `<div class="pempty">${quiet("No shortcut has that name")}</div>`),
      { right: changed ? press("resetKeys", "Reset all", "", "", { sm: true }) : "" },
    ];
  },
  browser: () => {
    const x = PX(),
      s = sub();
    if (s) {
      const i = +s,
        site = x.sites[i];
      if (!site) return ["Browser", "", { lead: upBtn("browser", "Browser") }];
      return [
        site.n,
        /* One list: each permission's state is its picker, so changing one never moves the row to another group */
        sec("Permissions", Object.keys(site.p).map((p) => L(p, "", pickOf(xk(`sites.${i}.p.${p}`, PERMS), p), { lead: ic(SITE[p]) }))),
        { lead: upBtn("browser", "Browser"), right: Q.sure === "site" ? sure("site", "Forget", "forget", `data-i="${i}"`) : press("sure_", "Forget this site", "", 'data-id="site"', { sm: true }) },
      ];
    }
    return [
      "Browser",
      sec("", [
        L("Search with", "", pickOf(xk("engine", () => plain("Google", "DuckDuckGo", "Kagi", "Bing", "Brave")), "Search with")),
        L("Agents may use your tabs", "", pickOf(xk("access", () => plain("Ask first", "Always", "Never")), "Agents may use your tabs")),
      ]) +
        sec(
          "Sites",
          x.sites.length
            ? x.sites.map((st, i) =>
                L(st.n, "", end(`<span class="picons">${Object.entries(st.p).map(([p, v]) => `<span title="${p}: ${v}" ${v === "Block" ? "data-no" : ""}>${ic(SITE[p], 14)}</span>`).join("")}</span>`, chev), { lead: ic("globe"), go: pgo("browser/" + i) }),
              )
            : [L("No site has asked for anything", "", "", { off: true })],
        ),
    ];
  },
};
/* Narrow, with the sidebar hidden: the way out and the other pages sit at the head of the page */
const narrowLead = () =>
  `<span class="pnarrow">${btn("leave", "arrow-left", "Leave Settings")}${chip(`data-pop="ppages" aria-haspopup="menu" aria-expanded="${U.pop === "ppages"}"`, `<b>Settings</b>${ic("chevron-down", 13)}`)}</span>`;
Object.assign(POPS, {
  ppages: () => PREFS.map((g) => g.map(([k, i, t]) => mi(`data-page="${k}"`, i, t, { on: base() === k, end: base() === k ? ic("check", 14) : "" })).join("")).join("<hr>"),
});
const settings = () => {
  Q.enter ??= U.page;
  if (!connHome()) Q.held = null;
  if (U.page !== "usage") utipOff();
  const [h, b, o = {}] = PAGE[base()](),
    p = pageOf(h, "", b, thin() && U.peek !== "yes" && !o.lead ? { ...o, lead: narrowLead() } : o);
  /* Only the page you open Settings on fades in; the rest are there at once. */
  return Q.enter === U.page ? p.replace('class="scroll page"', 'class="scroll page penter"') : p;
};
/* Boot reads PAGES to open a page from the address: a page under another counts. */
const PAGES = new Proxy(PAGE, { get: (o, k) => (typeof k === "string" ? o[k.split("/")[0]] : undefined) });
/* Row menus */
const MENUS = {};
Object.assign(POPS, { pmenu: () => (MENUS[U.of.split(":")[0]]?.(U.of.split(":").slice(1).join(":")) ?? "") });
Object.assign(RIGHT, { pmenu: 1 });
const leaveSettings = () => {
  U.page = null;
  Q = {};
  unpeek();
};
Object.assign(ACT, {
  settings() {
    U.sure = false;
    if (prefs()) return leaveSettings();
    U.page = "general";
    Q = {};
    if (thin()) U.peek = "yes";
  },
  leave: leaveSettings,
  /* Escape: what is open on the page first, then the page above, then out of Settings. */
  back() {
    if (Q.rec || Q.clash || Q.sure || Q.ren || Q.err) {
      Q.rec = Q.clash = Q.sure = Q.ren = Q.err = null;
      return;
    }
    if (Q.find) return (Q.find = "");
    if (sub()) return (U.page = U.page.split("/").slice(0, -1).join("/"));
    leaveSettings();
  },
  up(q, b) {
    Q.sure = Q.ren = null;
    U.page = b.dataset.to;
  },
  accounts() {
    U.page = "connectors";
  },
  hit(q, b) {
    U.page = b.dataset.pg;
    Q.find = "";
    Q.lit = b.dataset.n;
    if (U.page === "connectors") Q.cshow = PX().cq = "";
    if (thin()) unpeek();
    later(0, () => $("#view .ln.lit")?.scrollIntoView({ block: "center" }));
  },
  pic: () => chooser.click(),
  /* The test arrives as the system shows it: a banner at the top right of the screen, outside the window */
  test() {
    osNote("This is a test");
  },
  rec(q, b) {
    Q.clash = null;
    Q.err = null;
    Q.rec = Q.rec === b.dataset.id ? null : b.dataset.id;
  },
  unkey(q, b) {
    delete PX().keys[b.dataset.id];
  },
  resetKeys() {
    PX().keys = {};
    Q.rec = Q.clash = null;
  },
  take() {
    const { n, c, other } = Q.clash;
    PX().keys[other] = "";
    setKey(n, c);
    toast(`${other} has no shortcut now`);
    Q.clash = null;
  },
  unsure() {
    Q.sure = Q.clash = null;
  },
  sure_(q, b) {
    Q.sure = b.dataset.id;
  },
  forget(q, b) {
    PX().sites.splice(+b.dataset.i, 1);
    Q.sure = null;
    U.page = "browser";
  },
});
/* Recording a shortcut takes every key before the app does. A click anywhere else stops it. */
addEventListener(
  "keydown",
  (e) => {
    if (e.target.matches?.("[data-navfind]") && e.key === "Enter") {
      e.preventDefault();
      e.stopImmediatePropagation();
      return $("#prefs .phits .row")?.click();
    }
    if (!Q.rec || !prefs()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      Q.rec = Q.err = null;
      return draw();
    }
    if (["Meta", "Control", "Alt", "Shift", "CapsLock", "Fn"].includes(e.key)) return;
    const c = comboOf(e);
    if (!c) {
      Q.err = 1;
      return draw();
    }
    const n = Q.rec,
      other = owner(c, n);
    Q.rec = Q.err = null;
    if (other) Q.clash = { n, c, other };
    else setKey(n, c);
    draw();
  },
  true,
);
addEventListener(
  "pointerdown",
  (e) => {
    if (Q.rec && !e.target.closest?.(".prec")) {
      Q.rec = Q.err = null;
      draw();
    }
  },
  true,
);
/* Agents: what new sessions start with, and each agent installed, with its accounts. */
const CODE = "KQ7M-2XPA";
/* What an account has left now, as the sidebar's ring says it */
const acctLeft = (by) => {
  const p = plans().find((y) => y.by === by);
  return p ? `<span class="pleft" title="Resets at ${esc(p.now[2])}">${ring(p.now[0], "", 16)}${p.now[0]}% left</span>` : "";
};
const agentCard = (a) => {
  const x = PX(),
    w = Q.wait?.["sign-" + a.by],
    ins = Q.wait?.["inst-" + a.by],
    signIn = !a.accounts.length && !w;
  const head = L(
    a.n,
    "",
    Q.sure === "rm-" + a.by
      ? sure("rm-" + a.by, "Remove", "uninstall")
      : end(
          /* One slot: the version as text, and Update beside it only when there is one */
          Q.wait?.["upd-" + a.by] ? end(spin, quiet("Updating")) : end(quiet(a.v), a.next ? upd("agentUpdate", a.by, a.next) : ""),
          signIn ? press("signin", "Sign in", "", `data-id="${a.by}"`, { sm: true }) : "",
          dots("agent:" + a.by),
        ),
    { lead: logo(a.by, 18) },
  );
  if (ins) return card([L(a.n, "", end(spin, quiet("Installing")), { lead: logo(a.by, 18) })], "pagent");
  const rows = a.accounts.map((ac) =>
    L(ac.n, "", Q.sure === ac.id ? sure(ac.id, "Sign out", "signout", `data-by="${a.by}"`) : end(ac.first ? acctLeft(a.by) : "", quiet([ac.plan, a.accounts.length > 1 && ac.first ? "default" : ""].filter(Boolean).join(", ")), dots(`acct:${a.by}:${ac.id}`)), { c: "pin" }),
  );
  const add = w
    ? L(`Enter ${CODE} in your browser`, "", end(btn("copyCode", "copy", "Copy the code", "", 15), spin, press("unwait", "Cancel", "", `data-id="sign-${a.by}"`, { sm: true })), { c: "pin" })
    : "";
  return card([head, ...rows, add], "pagent");
};
/* What agents may do without asking, in the composer's words */
const permTiles = () => {
  const k = xk("perm");
  return `<div class="ptiles" role="radiogroup" aria-label="Permissions">${Object.entries(ACCESS)
    .map(([v, [i, n]]) => `<button type="button" role="radio" ${v === "full" && val(k) !== v ? 'data-act="fullAccess"' : `data-set="${k}"`} data-v="${v}" aria-checked="${val(k) === v}">${ic(i)}<b>${n}</b></button>`)
    .join("")}</div>`;
};
const addBtn = (menu, label) => bt(`data-pop="pmenu" data-of="${menu}" aria-haspopup="menu" aria-expanded="${U.pop === "pmenu" && U.of === menu}"`, label, { icon: "plus", sm: true });
const AGENTS = [
  ["claude", "Claude", "2.2.0"],
  ["codex", "Codex", "0.98.1"],
  ["grok", "Grok", "1.4.0"],
  ["opencode", "OpenCode", "0.15.2"],
];
/* Connectors */
const logoOf = (c) => (APPS[c.n] ? app(c.n) : `<b>${esc(initials(c.n))}</b>`);
const connOf = (id) => PX().conns.find((c) => c.id === id);
const waitRow = (k, t) => end(spin, quiet(t), press("unwait", "Cancel", "", `data-id="${k}"`, { sm: true }));
const connBad = (c) => c.down || c.accounts.some((a) => a.bad);
/* A connector in the grid: its mark, its name, who it is signed in as, and one thing at the end. Not connected yet, it has no accounts.
   The workspace dialog gives one account to a row: o.a, what ends it (o.end) and what signs it in (o.sign). */
const connRow = (c, o = {}) => {
  const cancel = (k) => end(spin, btn("unwait", "x", "Cancel", `data-id="${k}"`, 14)),
    k = "c" + c.id,
    lead = logoOf(c);
  if (!c.accounts) {
    const w = Q.wait?.["conn-" + c.id];
    return L(c.n, w ? "Finish in your browser" : "", w ? cancel("conn-" + c.id) : btn("connect", "plus", `Connect ${c.n}`, `data-id="${c.id}" data-look="raise"`, 15), { lead, k });
  }
  const bad = (o.a ? [o.a] : c.accounts).find((a) => a.bad),
    key = c.down ? "up-" + c.id : bad ? "re-" + bad.id : "",
    w = key && Q.wait?.[key];
  return L(
    c.n,
    w ? (c.down ? "Connecting" : "Finish in your browser") : c.down ? "Not reachable" : bad ? "Signed out" : o.a ? o.a.n : c.accounts.length > 1 ? `${c.accounts.length} accounts` : (c.accounts[0]?.n ?? ""),
    w
      ? cancel(key)
      : c.down
        ? press("connRetry", "Try again", "", `data-pc="${c.id}"`, { sm: true })
        : bad
          ? press(o.sign ?? "reauth", "Sign in", "", `data-pc="${c.id}" data-id="${bad.id}"`, { sm: true })
          : o.end
            ? o.end
            : Q.held?.[c.id]
              ? `<span class="pok" role="img" aria-label="Connected">${ic("check", 15)}</span>`
              : chev,
    { lead, k: o.a?.id ?? k, go: o.a ? "" : pgo("connectors/" + c.id), bad: c.down && !w },
  );
};
/* What you just connected or signed in to stays where it is, with a check, until you leave the page or change the filter. */
const hold = (id, g) => connHome() && (Q.held = { ...Q.held, [id]: Q.held?.[id] ?? g });
const connHome = () => base() === "connectors" && (!sub() || sub() === "browse");
back["x.cshow"] = [
  () => Q.cshow ?? "all",
  (v) => {
    Q.cshow = v;
    Q.held = null;
  },
];
OPTS["x.cshow"] = () => [
  ["all", "All"],
  ["connected", "Connected"],
  ["available", "Available"],
];
const connectors = () => {
  const x = PX(),
    s = sub();
  if (s === "custom") {
    const u = x.cu.url.trim(),
      bad = Q.badUrl && !/^https:\/\/\S+\.\S+/.test(u);
    return [
      "Add by address",
      sec("", [
        L("Address", bad ? "Starts with https://" : "", input(xk("cu.url"), "Address", 'placeholder="https://mcp.example.com/mcp"', "pwide"), { bad }),
        L("Name", "", input(xk("cu.n"), "Name", 'placeholder="Optional"', "pwide")),
      ]) + `<div class="pfoot">${press("addCustom", "Add connector", "", u ? "" : "disabled", { k: "main" })}</div>`,
      { lead: upBtn("connectors", "Connectors") },
    ];
  }
  if (s && s !== "browse") {
    const c = connOf(s);
    if (!c) return ["Connectors", "", { lead: upBtn("connectors", "Connectors") }];
    const w = Q.wait?.["acc-" + c.id];
    return [
      c.n,
      sec("Accounts", [
        ...c.accounts.map((a) =>
          L(
            a.n,
            "",
            Q.sure === a.id
              ? sure(a.id, "Sign out", "signoutConn", `data-pc="${c.id}"`)
              : Q.wait?.["re-" + a.id]
                ? waitRow("re-" + a.id, "Finish in your browser")
                : end(
                    a.bad ? sign("ask", "Signed out") + press("reauth", "Sign in again", "", `data-pc="${c.id}" data-id="${a.id}"`, { sm: true }) : "",
                    chip(`data-pop="where" data-of="${c.id}:${a.id}" aria-haspopup="menu" aria-expanded="${U.pop === "where" && U.of === c.id + ":" + a.id}"`, `<b>${esc(wsSay(a.ws))}</b>${ic("chevron-down", 13)}`, { c: "pws" }),
                    dots(`cacct:${c.id}:${a.id}`),
                  ),
          ),
        ),
        w ? L("Finish in your browser", "", waitRow("acc-" + c.id, "")) : `<div class="ln pact">${press("addAcct", "Add another account", "plus", `data-id="${c.id}"`, { k: "quiet", sm: true })}</div>`,
      ]) +
        (c.own ? sec("", [L("Address", "", quiet(esc(c.own))), ...(c.down || Q.wait?.["up-" + c.id] ? [L("Status", "", Q.wait?.["up-" + c.id] ? end(spin, quiet("Connecting")) : end(sign("stop", "Not reachable"), quiet("Not reachable"), press("connRetry", "Try again", "", `data-pc="${c.id}"`, { sm: true })))] : [])]) : "") +
        ["It can read", "It can change"].map((h, g) => sec(h, c.tools[g].map((t, i) => L(t.n, "", toggle(xk(`conns.${PX().conns.indexOf(c)}.tools.${g}.${i}.on`), t.n))))).join(""),
      { lead: upBtn("connectors", "Connectors"), right: Q.sure === "conn" ? sure("conn", "Remove", "rmConn", `data-pc="${c.id}"`) : dots("conn:" + c.id) },
    ];
  }
  /* Everything in one page: what needs you, what is connected, then what can be. "connectors/browse" opens it on what can be. */
  if (s === "browse") Q.cshow ??= "available";
  const show = Q.cshow ?? "all",
    q = (x.cq ?? "").trim().toLowerCase(),
    hit = (n, more = []) => !q || [n, ...more].some((t) => t.toLowerCase().includes(q)),
    held = Q.held ?? {},
    have = x.conns.filter((c) => hit(c.n, c.accounts.map((a) => a.n))),
    needs = have.filter((c) => (connBad(c) || held[c.id] === "needs") && held[c.id] !== "free").sort((a, b) => !!b.down - !!a.down),
    on = have.filter((c) => !needs.includes(c) && held[c.id] !== "free"),
    free = CATALOG.filter((c) => hit(c.n) && (!connOf(c.id) || held[c.id] === "free")).map((c) => connOf(c.id) ?? c),
    theirs = x.theirs.map((t, i) => [t, i]).filter(([t]) => hit(t.n)),
    body =
      (show === "available" ? "" : sec("Needs you", needs.map(connRow)) + sec("Connected", on.map(connRow))) +
      (show === "connected" ? "" : sec("Google", free.filter((c) => c.google).map(connRow)) + sec("Popular", free.filter((c) => !c.google).map(connRow))) +
      (show === "available"
        ? ""
        : sec(
            "From your agents",
            theirs.map(([t, i]) => L(t.n, "", end(`<span class="plogos">${t.by.map((b) => logo(b, 14)).join("")}</span>`, toggle(xk(`theirs.${i}.on`), t.n)), { lead: ic("plug", 18), k: "t" + i })),
          ));
  return [
    "Connectors",
    `<div class="ptool pctool">${seg("x.cshow")}${findBox(`data-box="${xk("cq")}"`, "Search connectors", x.cq ?? "")}${bt(pgo("connectors/custom"), "Add your own", { icon: "plus" })}</div><div class="pconns">${
      body || (q ? `<div class="pempty">${quiet("No connector has that name")}</div>` : none(ic("plug", 22), "No connectors yet", "", ""))
    }</div>`,
    s ? { lead: upBtn("connectors", U.wsFrom ? "Back to the workspace" : "Connectors") } : {},
  ];
};
/* Machines */
const macOf = (id) => PX().machines.find((m) => m.id === id);
const macState = (m) => (Q.wait?.["try-" + m.id] ? "Connecting" : m.up ? "" : m.state ?? "Not responding");
const spark = (l) => {
  const w = 120,
    h = 24,
    pts = l.map((v, i) => `${((i / (l.length - 1)) * w).toFixed(1)},${(h - (v / 100) * h).toFixed(1)}`).join(" ");
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
};
/* A system notification, as macOS draws it: on the screen, not in the window. It leaves on its own, on a click, or with Escape. */
let osOff = null;
const osNote = (t, h = "Crew") => {
  osOff?.();
  const e = document.createElement("div");
  e.className = "osnote";
  e.setAttribute("role", "status");
  e.innerHTML = `<span class="osicon">${CREW}</span><span class="ost"><b>${esc(h)}</b><span>${esc(t)}</span></span><small>now</small>`;
  document.body.append(e);
  requestAnimationFrame(() => (e.dataset.on = "yes"));
  const key = (k) => k.key === "Escape" && (k.stopImmediatePropagation(), k.preventDefault(), osOff());
  const tm = setTimeout(() => osOff(), 5000);
  osOff = () => {
    clearTimeout(tm);
    removeEventListener("keydown", key, true);
    e.dataset.on = "no";
    setTimeout(() => e.remove(), 260);
    osOff = null;
  };
  addEventListener("keydown", key, true);
  e.onclick = () => osOff();
};
/* An update waiting: the sidebar's blue text button, the version it brings in its title */
const upd = (act, id, v) => press(act, "Update", "", `data-id="${id}" title="Update to ${v}"`, { k: "quiet", sm: true, tone: "info" });
const macCtl = (m) => {
  const st = macState(m);
  if (Q.wait?.["try-" + m.id]) return end(spin, quiet("Connecting"));
  if (Q.wait?.["upd-" + m.id]) return end(spin, quiet("Updating"));
  if (st) return end(sign("stop", st), quiet(st), press("macRetry", st === "Needs Tailscale" ? "Install Tailscale" : "Try again", "", `data-id="${m.id}"`, { sm: true }));
  if (m.next) return upd("macUpdate", m.id, m.next);
  return "";
};
const FOUND = [
  ["Mac mini", "monitor"],
  ["Work laptop", "laptop"],
  ["Garage Pi", "server"],
];
const STEPS = ["Find it on your network", "Sign in", "Install Crew", "Start it", "Look for agents"];
const machines = () => {
  const x = PX(),
    s = sub();
  if (s === "add") {
    const a = Q.add;
    if (a)
      return [
        a.step >= STEPS.length ? `${a.n} is ready` : `Adding ${a.n}`,
        sec(
          "",
          STEPS.map((t, i) =>
            L(t, "", i < a.step ? `<span class="pok">${ic("check", 15)}</span>` : i === a.step ? (i === 2 ? end(meter(a.p), spin) : spin) : "", { off: i > a.step }),
          ),
        ) + (a.step >= STEPS.length ? `<div class="pfoot">${press("addDone", "Done", "", "", { k: "main" })}</div>` : ""),
        { lead: upBtn("machines", "Machines"), right: a.step < STEPS.length ? press("unadd", "Cancel", "", "", { sm: true }) : "" },
      ];
    const taken = x.machines.map((m) => m.n);
    return [
      "Add a machine",
      sec(
        "On your network",
        FOUND.filter(([n]) => !taken.includes(n)).map(([n, i]) => L(n, "", press("macAdd", "Add", "", `data-n="${n}" data-i="${i}"`, { sm: true }), { lead: ic(i) })).concat([L("Phone", "", quiet("Not supported"), { lead: ic("app-window"), off: true })]),
      ) + sec("", [L("Address", "", end(input(xk("addr"), "Address", 'placeholder="studio.tail.example"', "pwide"), press("macAdd", "Add", "", 'data-n=""', { sm: true })))]),
      { lead: upBtn("machines", "Machines") },
    ];
  }
  if (s) {
    const m = macOf(s);
    if (!m) return ["Machines", "", { lead: upBtn("machines", "Machines") }];
    const i = x.machines.indexOf(m),
      central = x.keeper === m.id;
    return [
      m.n,
      sec("", [L("Name", "", input(xk(`machines.${i}.n`), "Name", "", "pwide")), L("Crew", "", end(quiet("Version " + m.v), m.next ? macCtl(m) : "")), ...(macState(m) ? [L("Status", "", macCtl(m))] : [])]) +
        (m.up
          ? sec("Load", [
              L("CPU", "", end(spark(m.cpu), `<em class="pnum">${Math.round(m.cpu.at(-1))}%</em>`)),
              L("Memory", "", end(spark(m.ram), `<em class="pnum">${Math.round((m.ram.at(-1) / 100) * m.of)} of ${m.of} GB</em>`)),
            ])
          : "") +
        sec("Agents", m.by.map((b) => L(AGENTS.find((a) => a[0] === b)[1], "", "", { lead: logo(b, 18) }))) +
        sec("Workspaces", m.ws.map((id) => L(wsName(id), "", "", { lead: tile({ name: wsName(id), home: id === "w:Home" }, 24) }))) +
        (Q.log === m.id ? sec("Log", [code(LOG(m))], { bare: true }) : ""),
      {
        lead: upBtn("machines", "Machines"),
        right:
          Q.sure === "mac"
            ? central
              ? end(quiet("Move your accounts to another machine first"), press("unsure", "Cancel", "", "", { sm: true }))
              : sure("mac", "Remove", "rmMac", `data-pc="${m.id}"`)
            : dots("mac:" + m.id),
      },
    ];
  }
  const ups = x.machines.filter((m) => m.up);
  return [
    "Machines",
    sec(
      "",
      x.machines.map((m) => L(m.n, "", end(macCtl(m), chev), { lead: ic(m.ico), go: pgo("machines/" + m.id) })),
    ) +
      sec("", [
        L("Central machine", "", pickOf(xk("keeper", () => ups.map((m) => [m.id, m.n, m.ico])), "Central machine")),
        L("Tailscale", "", x.tail ? quiet("Connected as ana") : Q.wait?.tail ? end(spin, quiet("Installing")) : press("tail", "Install Tailscale", "", "", { sm: true })),
      ]),
    { right: bt(pgo("machines/add"), "Add a machine", { icon: "plus" }) },
  ];
};
const LOG = (m) =>
  [
    `12:02:11  crew ${m.v} started`,
    "12:02:12  listening on 100.64.0.7:7420",
    `12:02:14  ${m.by.length} agents found`,
    m.up ? "12:40:03  session started: Redesign the app layout" : "12:40:03  lost the connection",
    m.up ? "12:58:47  session finished" : "12:40:33  gave up after 30 seconds",
  ].join("\n");
/* Usage: the meters the sidebar shows, a month of days, and the rings on the sidebar. */
const DAYS = { Mon: "Monday", Thu: "Thursday", Sun: "Sunday" };
/* The sidebar's usage button draws a ring per plan in plans() order: hide the ones turned off here. */
const ringStyle = (l, x) => {
  const st = document.getElementById("prings") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "prings" }));
  st.textContent = l.map((p, i) => (x.rings[p.by] === false ? `.usage .use1:nth-child(${i + 1}) { display: none; }` : "")).join("");
};
/* A plan's two limits side by side. */
const planLimits = (p) =>
  `<div class="plims">${[
    ["This session", p.now[0], `Resets at ${p.now[2]}`, p.now[3]],
    ["This week", p.week[0], `Resets on ${DAYS[p.week[2]] ?? p.week[2]}`],
  ]
    .map(([n, v, at, out]) => `<div class="plim"><div><span class="t"><b>${n}</b></span><em ${low(v)}>${v}% left</em></div>${meter(v)}<div><small>${esc(at)}</small>${out ? `<small data-warn>${esc(out)}</small>` : ""}</div></div>`)
    .join("")}</div>`;
/* The last 30 days: tokens by provider and model, the same numbers every time. A model's v is [input, output, cache read, cache write]. */
const USED = {
  claude: [["Opus 5.5", 3.1], ["Sonnet 5.5", 1.3], ["Haiku 5.5", 0.35]],
  codex: [["GPT-6 Astra", 1.7], ["GPT-6 Luna", 0.5]],
  grok: [["Grok 4.7", 0.8]],
};
const TOKENS = ["Input", "Output", "Cache read", "Cache write"];
const used_ = {};
const usedDays = () =>
  (used_[S.state] ??= Array.from({ length: 30 }, (_, i) => {
    const d = new Date(2026, 11, 23 - 29 + i),
      big = S.state === "stress",
      f = 1e6 * (big ? 640 : 1) * (d.getDay() % 6 ? 1 : 0.35) * (i === 29 ? 0.6 : 1);
    return {
      d,
      by: plans().map((p, k) => {
        const models = (big ? MODELS.filter((m) => m[0] === p.by).map((m, j) => [m[1], 3 / (j + 1)]) : (USED[p.by] ?? []))
          .map(([n, v], j) => {
            const w = 1 + 0.45 * Math.sin(i * 0.7 + k * 2 + j) + 0.32 * Math.sin(i * 2.1 + j * 3 + k),
              t = j && w < 0.6 ? 0 : f * v * w;
            return { n, t, v: [0.045 + 0.01 * Math.sin(i + j), 0.012 + 0.004 * Math.sin(i * 1.7 + j), 0, 0.11 + 0.03 * Math.sin(i * 0.9 + k)].map((x) => x * t) };
          })
          .filter((m) => m.t);
        for (const m of models) m.v[2] = m.t - m.v[0] - m.v[1] - m.v[3];
        return { by: p.by, models, t: models.reduce((a, m) => a + m.t, 0) };
      }),
    };
  }));
const tokens = (n) => {
  const [d, u] = n >= 1e12 ? [1e12, "T"] : n >= 1e9 ? [1e9, "B"] : n >= 1e6 ? [1e6, "M"] : n >= 1e3 ? [1e3, "K"] : [1, ""],
    v = n / d;
  return (v < 10 && u ? v.toFixed(1).replace(".0", "") : Math.round(v)) + u;
};
/* The axis ends on a round number, and so does its half. */
const roundTop = (n) => {
  const k = 10 ** Math.floor(Math.log10(Math.max(n, 1)));
  return [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((m) => m * k >= n) * k;
};
/* A provider's month, rounded as it is written, so the total is the sum of what you read. */
const monthOf = (by) => {
  const n = usedDays().reduce((a, y) => a + (y.by.find((b) => b.by === by)?.t ?? 0), 0),
    k = 1000 ** Math.floor(Math.log10(Math.max(n, 1)) / 3);
  return Math.round(n / k) * k;
};
const usedOn = () => {
  const l = plans().map((p) => p.by),
    on = l.filter((by) => !PX().useOff[by]);
  return on.length ? on : l;
};
const dayText = (d, long) => d.toLocaleDateString("en-US", { ...(long ? { weekday: "long" } : {}), month: "short", day: "numeric" });
const monthBox = () => {
  const l = usedDays(),
    on = usedOn(),
    of = (y) => y.by.filter((b) => on.includes(b.by)),
    sum = (y) => of(y).reduce((a, b) => a + b.t, 0),
    top = roundTop(Math.max(...l.map(sum))),
    at = Q.day ?? 29;
  return `<div class="umonth"><div class="ukeys" role="group" aria-label="Providers">${plans()
    .map(({ by }) => {
      const is = on.includes(by);
      return chip(
        `data-act="useBy" data-id="${by}" role="checkbox" aria-checked="${is}" ${is && on.length === 1 ? 'aria-disabled="true"' : ""}`,
        `<i class="uby" data-by="${by}"></i>${logo(by, 14)}<b>${BY[by]}</b><span>${tokens(monthOf(by))}</span>`,
        { c: "ukey" },
      );
    })
    .join("")}<span class="usum">${tokens(on.reduce((a, by) => a + monthOf(by), 0))} tokens</span></div><div class="uplot">${[top, top / 2, 0]
    .map((v, i) => `<span class="ugrid" data-k="g${i}" style="--y:${50 * (2 - i)}%"><small>${v ? tokens(v) : 0}</small></span>`)
    .join("")}<div class="udays" role="group" aria-label="Tokens each day">${l
    .map((y, i) => {
      const seen = of(y).filter((b) => b.t);
      return `<span class="uday" role="img" data-i="${i}" data-k="d${i}" tabindex="${i === at ? 0 : -1}" aria-label="${dayText(y.d, true)}: ${tokens(sum(y))} tokens. ${seen.map((b) => `${BY[b.by]} ${tokens(b.t)}`).join(", ")}">${y.by
        .map((b) => {
          const n = seen.indexOf(b);
          return `<i class="uby" data-by="${b.by}" data-k="${b.by}" ${n > 0 ? "data-over" : ""} ${n >= 0 && n === seen.length - 1 ? "data-top" : ""} style="--h:${n < 0 ? 0 : ((b.t / top) * 100).toFixed(2)}%"></i>`;
        })
        .join("")}</span>`;
    })
    .join("")}</div></div><div class="uaxis" aria-hidden="true">${[6, 13, 20].map((i) => `<small style="--x:${((i + 0.5) / 30) * 100}%">${dayText(l[i].d)}</small>`).join("")}<small data-end>Today</small></div></div>`;
};
/* A day's detail, over the chart while the pointer or the keys are on its column. It is not part of the page, so nothing moves. */
const dayTip = (i) => {
  const y = usedDays()[i],
    l = y.by.filter((b) => usedOn().includes(b.by) && b.t),
    row = (h, v, t, c) => `<tr class="${c}"><th scope="row">${h}</th>${v.map((n) => `<td>${tokens(n)}</td>`).join("")}<td>${tokens(t)}</td></tr>`,
    add = (ms) => ms.reduce((a, m) => a.map((n, j) => n + m.v[j]), [0, 0, 0, 0]);
  return `<header><b>${i === 29 ? "Today" : dayText(y.d, true)}</b><b>${tokens(l.reduce((a, b) => a + b.t, 0))} tokens</b></header><table><thead><tr><td></td>${TOKENS.map((t) => `<th scope="col">${t}</th>`).join("")}<th scope="col">Total</th></tr></thead>${l
    .map((b) => {
      const few = b.models.slice(0, b.models.length > 4 ? 3 : 4),
        rest = b.models.slice(few.length);
      return `<tbody>${row(`<i class="uby" data-by="${b.by}"></i>${BY[b.by]}`, add(b.models), b.t, "utp")}${few.map((m) => row(esc(m.n), m.v, m.t, "")).join("")}${rest.length ? row(`and ${rest.length} more`, add(rest), rest.reduce((a, m) => a + m.t, 0), "") : ""}</tbody>`;
    })
    .join("")}</table>`;
};
let utip = null;
function utipOff() {
  utip?.remove();
  utip = null;
  $("#view .uday[data-lit]")?.removeAttribute("data-lit");
}
const utipOn = (d) => {
  if (utip?.dataset.i === d.dataset.i) return;
  utipOff();
  const w = $("#win"),
    r = w.getBoundingClientRect(),
    c = d.getBoundingClientRect();
  utip = Object.assign(document.createElement("div"), { className: "utip pop", innerHTML: dayTip(+d.dataset.i) });
  utip.setAttribute("role", "tooltip");
  utip.dataset.i = d.dataset.i;
  d.dataset.lit = "";
  w.append(utip);
  /* Beside the day, from the top of the chart down. With no room under it, over the filter's chips, never on them. */
  const { offsetWidth: tw, offsetHeight: th } = utip,
    top = c.top - r.top,
    over = $(".ukeys").getBoundingClientRect().top - r.top - th - 8,
    below = top + th + 8 <= r.height || over < 8,
    mid = c.left - r.left + c.width / 2,
    side = mid + tw + 26 < r.width ? mid + 18 : mid - tw - 18;
  utip.style.left = Math.max(8, Math.min(below ? side : mid - tw / 2, r.width - tw - 8)) + "px";
  utip.style.top = (below ? top : over) + "px";
};
document.addEventListener("pointerover", (e) => {
  const d = e.target.closest?.(".uday");
  if (d) utipOn(d);
  else if (utip) utipOff();
});
document.addEventListener("focusin", (e) => e.target.matches?.(".uday:focus-visible") && utipOn(e.target));
document.addEventListener("focusout", (e) => e.target.matches?.(".uday") && utipOff());
document.documentElement.addEventListener("pointerleave", utipOff);
addEventListener("scroll", () => utip && utipOff(), true);
addEventListener(
  "keydown",
  (e) => {
    const d = e.target.closest?.(".uday"),
      i = d ? { ArrowLeft: +d.dataset.i - 1, ArrowRight: +d.dataset.i + 1, Home: 0, End: 29 }[e.key] : undefined;
    if (i !== undefined) {
      e.preventDefault();
      e.stopImmediatePropagation();
      Q.day = Math.max(0, Math.min(29, i));
      d.tabIndex = -1;
      const to = $(`#view .uday[data-i="${Q.day}"]`);
      to.tabIndex = 0;
      return to.focus();
    }
    if (!utip) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    if (!["Meta", "Control", "Alt", "Shift"].includes(e.key)) utipOff();
  },
  true,
);
const usageBody = () => {
  const x = PX(),
    l = plans();
  ringStyle(l, x);
  return (
    l.map((p) => sec(`${logo(p.by, 16)}${esc(p.name)}<small class="pplan">${esc(p.plan)}</small>`, [planLimits(p)])).join("") +
    sec("Last 30 days", [S.state === "new" ? L("Nothing used yet", "", "", { off: true }) : monthBox()]) +
    sec("In the sidebar", [
      ...l.map((p) => {
        const on = x.rings[p.by] !== false,
          last = on && l.filter((y) => x.rings[y.by] !== false).length === 1;
        return L(p.name, "", toggle(xk(`rings.${p.by}`), p.name, { on, a: last ? "disabled" : "" }), { lead: ring(p.now[0], logo(p.by, 12), 24) });
      }),
      L("Refresh", "", pickOf(xk("every", () => plain("Every minute", "Every 5 minutes", "Every 15 minutes")), "Refresh")),
    ])
  );
};
ACT.useBy = (q, b) => {
  const { useOff } = PX(),
    by = b.dataset.id;
  if (useOff[by]) delete useOff[by];
  else if (usedOn().length > 1) useOff[by] = 1;
};
/* About */
/* Restarting to update leaves you on 0.43 */
const crewVer = () => window.sysVer?.() ?? (U.update || S.state === "new" ? "0.42" : "0.43");
/* An update on its way (system.js): available, downloading or ready. About offers what it brings. */
const comes = () => U.update || !!window.sysAbout?.();
const BUILD = () => [
  ["Version", crewVer() + ".0"],
  ["Commit", "b175890"],
  ["Electron", "39.2.1"],
  ["System", "macOS 26.1"],
];
const aboutPage = () => {
  const x = PX(),
    s = sub();
  if (s === "report")
    return [
      "Report a problem",
      sec("", [`<div class="ln tall">${area(xk("rep"), "What happened", "What happened?", 5)}</div>`, L("Include the logs", "", toggle(xk("logs"), "Include the logs"))]) +
        `<div class="pfoot">${press("report", "Send report", "", x.rep.trim() ? "" : "disabled", { k: "main" })}</div>`,
      { lead: upBtn("about", "About") },
    ];
  if (s === "news") {
    const n = comes() ? NEWS[0] : NEWS.find((y) => y[0] === crewVer());
    return [`What is new in ${n[0]}`, sec("", n[1].map((t) => L(t))), { lead: upBtn("about", "About") }];
  }
  if (s === "licenses") return ["Licenses", sec("", LICENSES.map(([n, l]) => L(n, "", quiet(l)))), { lead: upBtn("about", "About") }];
  const due = window.sysAbout?.(); /* available or downloading: what the line says and offers (system.js) */
  return [
    "About",
    `<div class="hero">${CREW}</div>` +
      sec("", [
        L(
          due?.[0] ?? (U.update ? "Version 0.43 is ready" : Q.checked ? "Crew is up to date" : "Version " + crewVer()),
          "",
          due?.[1] ?? (U.update ? press("restart", "Restart to update", "", "", { k: "main" }) : Q.wait?.check ? end(spin, quiet("Checking")) : press("check", "Check for updates", "", "", { sm: true })),
        ),
        L(`What is new in ${comes() ? NEWS[0][0] : crewVer()}`, "", chev, { go: pgo("about/news") }),
      ]) +
      sec("Help", [L("Report a problem", "", chev, { go: pgo("about/report") }), L("Licenses", "", chev, { go: pgo("about/licenses") })]) +
      sec("This build", [...BUILD().map(([n, t]) => L(n, "", quiet(t))), `<div class="ln pact">${press("copyBuild", "Copy all", "copy", "", { k: "quiet", sm: true })}</div>`]),
  ];
};
Object.assign(PAGE, {
  agents: () => {
    const x = PX(),
      have = x.agents.map((a) => a.by),
      more = AGENTS.filter(([b]) => !have.includes(b));
    return [
      "Agents",
      sec("New sessions", [
        L("Model", "", modelOf(xk("model"), "Model")),
        L("Effort", "", pickOf(xk("effort", () => plain(...EFFORTS)), "Effort")),
        L("Start on", "", pickOf(xk("on", () => x.machines.filter((m) => m.up).map((m) => [m.n, m.n, m.ico])), "Start on")),
      ]) +
        sec("Permissions", [permTiles()], { bare: true }) +
        sec("Bots", [L("Start a new conversation after", "", pickOf(xk("fill", () => plain("100k tokens", "300k tokens", "500k tokens", "1M tokens")), "Start a new conversation after"))]) +
        sec("Installed", x.agents.length ? x.agents.map(agentCard) : [""], {
          bare: true,
          after: `<div class="pmore">${x.agents.some((a) => a.accounts.length) ? addBtn("addAccount", "Add account") : ""}${more.length ? addBtn("addAgent", "Add an agent") : ""}</div>`,
        }),
    ];
  },
  connectors,
  machines,
  usage: () => ["Usage", usageBody()],
  about: aboutPage,
});
/* Row menus */
Object.assign(MENUS, {
  agent: (by) => mi('data-act="reinstall" data-id="' + by + '"', "refresh-cw", "Install again") + mi(`data-act="sure_" data-id="rm-${by}"`, "trash-2", "Remove"),
  acct: (of) => {
    const [by, id] = of.split(":"),
      a = PX().agents.find((y) => y.by === by),
      ac = a.accounts.find((y) => y.id === id);
    return (ac.first || a.accounts.length < 2 ? "" : mi(`data-act="first" data-by="${by}" data-id="${id}"`, "star", "Make default")) + mi(`data-act="sure_" data-id="${id}"`, "log-out", "Sign out");
  },
  addAccount: () => PX().agents.map((a) => mi(`data-act="signin" data-id="${a.by}"`, logo(a.by, 15), a.n)).join(""),
  addAgent: () => AGENTS.filter(([b]) => !PX().agents.some((a) => a.by === b)).map(([b, n]) => mi(`data-act="install" data-id="${b}"`, logo(b, 15), n)).join(""),
  conn: () => mi('data-act="sure_" data-id="conn"', "trash-2", "Remove connector"),
  cacct: (of) => mi(`data-act="sure_" data-id="${of.split(":")[1]}"`, "log-out", "Sign out"),
  mac: (id) => {
    const m = macOf(id);
    return (
      mi(`data-act="seeLog" data-id="${id}"`, "scroll-text", Q.log === id ? "Hide the log" : "See the log") +
      (m.up ? mi(`data-act="restartMac" data-id="${id}"`, "rotate-cw", "Restart Crew there") : "") +
      (id === "m1" ? "" : mi('data-act="sure_" data-id="mac"', "trash-2", "Remove"))
    );
  },
});
/* Which workspaces an account reaches */
Object.assign(POPS, {
  where: () => {
    const [cid, aid] = U.of.split(":"),
      a = connOf(cid)?.accounts.find((y) => y.id === aid);
    if (!a) return "";
    return `${mi('data-act="wsAll"', "", "Every workspace", { on: a.ws === "all" })}<hr>${hd("Only these")}<div class="scroll">${D.spaces
      .map((w) => mi(`data-act="wsOne" data-w="${esc(w.id)}"`, tile(w, 18), w.name, { on: a.ws !== "all" && a.ws.includes(w.id) }))
      .join("")}</div>`;
  },
});
Object.assign(RIGHT, { where: 1 });
const whereOf = () => {
  const [cid, aid] = U.of.split(":");
  return connOf(cid).accounts.find((y) => y.id === aid);
};
/* Waiting on something outside: a browser, an install. It ends by itself unless Cancel comes first. */
const wait = (k, ms, f) => {
  Q.wait = { ...Q.wait, [k]: 1 };
  const q = Q;
  setTimeout(() => {
    if (Q !== q || !Q.wait?.[k]) return;
    delete Q.wait[k];
    f();
    draw();
  }, ms);
};
/* A new account: an address not used there yet. */
const fresh = (l) => ["ana@studio.example", "ana@work.example", "ana@mail.example", "ana@fieldnotes.example"].find((n) => !l.some((a) => a.n === n)) ?? `ana+${nextId()}@mail.example`;
Object.assign(ACT, {
  unwait(q, b) {
    delete Q.wait?.[b.dataset.id];
  },
  signin(q, b) {
    const by = b.dataset.id;
    wait("sign-" + by, 2600, () => {
      const a = PX().agents.find((y) => y.by === by);
      a.accounts.push({ id: nextId(), n: fresh(a.accounts), plan: { claude: "Pro", codex: "Plus", grok: "SuperGrok", opencode: "Zen" }[by], first: !a.accounts.length });
      toast(`Signed in to ${a.n}`);
    });
  },
  copyCode() {
    navigator.clipboard?.writeText(CODE).catch(() => {});
    toast("Code copied");
  },
  agentUpdate(q, b) {
    const by = b.dataset.id;
    wait("upd-" + by, 1800, () => {
      const a = PX().agents.find((y) => y.by === by);
      a.v = a.next;
      a.next = "";
    });
  },
  reinstall(q, b) {
    wait("inst-" + b.dataset.id, 1600, () => {});
  },
  uninstall(q, b) {
    const x = PX();
    x.agents = x.agents.filter((a) => "rm-" + a.by !== Q.sure);
    Q.sure = null;
  },
  install(q, b) {
    const by = b.dataset.id,
      [, n, v] = AGENTS.find((a) => a[0] === by);
    PX().agents.push({ by, n, v, accounts: [] });
    wait("inst-" + by, 1800, () => {});
  },
  first(q, b) {
    PX()
      .agents.find((a) => a.by === b.dataset.by)
      .accounts.forEach((a) => (a.first = a.id === b.dataset.id));
  },
  signout(q, b) {
    const a = PX().agents.find((y) => y.by === b.dataset.by);
    a.accounts = a.accounts.filter((y) => y.id !== b.dataset.id);
    if (a.accounts.length && !a.accounts.some((y) => y.first)) a.accounts[0].first = true;
    Q.sure = null;
  },
  fullAccess() {
    askFirst({
      title: "Give every session full access?",
      line: "Agents on all your machines edit files and run commands without asking, from their next turn.",
      action: "Give full access",
      go: () => (setVal(xk("perm"), "full"), draw()),
    });
  },
  connect(q, b) {
    const id = b.dataset.id;
    hold(id, "free");
    wait("conn-" + id, 2200, () => {
      const c = CATALOG.find((y) => y.id === id);
      PX().conns.push({ ...c, accounts: [{ id: nextId(), n: fresh([]), ws: "all" }], tools: (TOOLS[id] ?? TOOLS.any).map((l) => l.map((n) => ({ n, on: true }))) });
      toast(`${c.n} is connected`);
    });
  },
  addAcct(q, b) {
    const id = b.dataset.id;
    wait("acc-" + id, 2200, () => connOf(id)?.accounts.push({ id: nextId(), n: fresh(connOf(id).accounts), ws: "all" }));
  },
  connRetry(q, b) {
    const c = connOf(b.dataset.pc);
    hold(c.id, "needs");
    wait("up-" + c.id, 1600, () => (c.down = false));
  },
  reauth(q, b) {
    const a = connOf(b.dataset.pc).accounts.find((y) => y.id === b.dataset.id);
    hold(b.dataset.pc, "needs");
    wait("re-" + a.id, 2000, () => (a.bad = false));
  },
  signoutConn(q, b) {
    const c = connOf(b.dataset.pc);
    c.accounts = c.accounts.filter((a) => a.id !== b.dataset.id);
    Q.sure = null;
    if (!c.accounts.length) {
      PX().conns.splice(PX().conns.indexOf(c), 1);
      U.page = "connectors";
    }
  },
  rmConn(q, b) {
    const x = PX(),
      c = connOf(b.dataset.pc);
    x.conns.splice(x.conns.indexOf(c), 1);
    Q.sure = null;
    U.page = "connectors";
    toast(`${c.n} is removed`);
  },
  addCustom() {
    const x = PX(),
      u = x.cu.url.trim();
    if (!/^https:\/\/\S+\.\S+/.test(u)) return (Q.badUrl = 1);
    const id = "own" + nextId(),
      n = x.cu.n.trim() || u.replace(/^https:\/\//, "").split("/")[0];
    x.conns.push({ id, n, own: u, accounts: [{ id: nextId(), n: "ana", ws: "all" }], tools: TOOLS.any.map((l) => l.map((t) => ({ n: t, on: true }))) });
    x.cu = { url: "", n: "" };
    Q.badUrl = null;
    U.page = "connectors/" + id;
  },
  wsAll() {
    whereOf().ws = "all";
    U.pop = "where";
  },
  wsOne(q, b) {
    const a = whereOf(),
      w = b.dataset.w,
      l = a.ws === "all" ? [] : a.ws.filter((y) => y !== w);
    a.ws = a.ws !== "all" && a.ws.includes(w) ? (l.length ? l : "all") : [...l, w];
    U.pop = "where";
  },
  macRetry(q, b) {
    const m = macOf(b.dataset.id);
    wait("try-" + m.id, 1600, () => {
      m.up = true;
      m.state = null;
      m.cpu ??= wave(32, 30, 12, 3);
      m.ram ??= wave(32, 60, 5, 4);
    });
  },
  macUpdate(q, b) {
    const m = macOf(b.dataset.id);
    wait("upd-" + m.id, 2000, () => {
      m.v = m.next;
      m.next = "";
      toast(`${m.n} is on ${m.v}`);
    });
  },
  restartMac(q, b) {
    const m = macOf(b.dataset.id);
    wait("try-" + m.id, 1600, () => {});
  },
  seeLog(q, b) {
    Q.log = Q.log === b.dataset.id ? null : b.dataset.id;
  },
  rmMac(q, b) {
    const x = PX(),
      m = macOf(b.dataset.pc);
    x.machines.splice(x.machines.indexOf(m), 1);
    Q.sure = null;
    U.page = "machines";
    toast(`${m.n} is removed`);
  },
  tail() {
    wait("tail", 2000, () => (PX().tail = true));
  },
  macAdd(q, b) {
    const n = b.dataset.n || (PX().addr ?? "").trim();
    if (!n) return;
    Q.add = { n, ico: b.dataset.i || "server", step: 0, p: 0 };
    const a = Q.add,
      tick = () => {
        if (Q.add !== a) return;
        if (a.step === 2 && a.p < 100) a.p = Math.min(100, a.p + 20);
        else a.step++;
        draw();
        if (a.step < STEPS.length) setTimeout(tick, a.step === 2 ? 260 : 700);
      };
    setTimeout(tick, 700);
  },
  unadd() {
    Q.add = null;
  },
  addDone() {
    const x = PX(),
      a = Q.add;
    x.machines.push({ id: nextId(), n: a.n, ico: a.ico, v: "0.42", up: true, ws: [], by: ["claude", "codex"], run: 0, cpu: wave(32, 18, 8, 2), ram: wave(32, 40, 5, 3), of: 16 });
    x.addr = "";
    Q.add = null;
    U.page = "machines";
  },
  check() {
    wait("check", 1400, () => window.sysFound?.() || (Q.checked = 1));
  },
  report() {
    PX().rep = "";
    U.page = "about";
    toast("Sent. Thank you");
  },
  copyBuild() {
    navigator.clipboard?.writeText(BUILD().map((r) => r.join(": ")).join("\n")).catch(() => {});
    toast("Copied");
  },
});
/* A machine's load moves while you look at it. */
setInterval(() => {
  if (base() !== "machines" || !sub() || document.hidden) return;
  const m = macOf(sub());
  if (!m?.up) return;
  for (const k of ["cpu", "ram"]) m[k] = [...m[k].slice(1), Math.max(2, Math.min(98, m[k].at(-1) + (Math.random() - 0.5) * (k === "cpu" ? 18 : 4)))];
  draw();
}, 1600);
