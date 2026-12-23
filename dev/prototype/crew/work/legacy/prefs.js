// PROTOTYPE, throwaway. The app's settings and the workspace's window, with everything the real app has today. The parts (ln, sec, seg...) are in places.js.
// X() is what settings hold, one for each state of the prototype. A control names a path in it: "x.sound.volume".
const XS = {},
  X = () => (XS[S.state] ??= seed(S.state));
const wave = (n, at, by, s) =>
  Array.from({ length: n }, (_, i) =>
    Math.max(2, Math.min(98, at + Math.sin((i + s) * 0.9) * by + Math.sin((i + s) * 2.3) * by * 0.5)),
  );
const TOOLS = {
  gmail: [
    ["Search mail", "Read a thread", "List labels"],
    ["Send mail", "Save a draft", "Label or archive", "Move to trash"],
  ],
  calendar: [
    ["List events", "Find free time"],
    ["Create an event", "Change an event", "Delete an event"],
  ],
  drive: [
    ["Search files", "Read a file", "Download a file"],
    ["Upload a file", "Move or rename", "Share a file"],
  ],
  github: [
    ["Read code", "Search issues", "Read a pull request"],
    ["Open an issue", "Comment", "Open a pull request", "Merge"],
  ],
  linear: [
    ["Search issues", "Read a project"],
    ["Create an issue", "Change an issue"],
  ],
  any: [
    ["Search", "Read"],
    ["Create", "Change", "Delete"],
  ],
};
const tools_ = (id) => (TOOLS[id] ?? TOOLS.any).map((l) => l.map((n) => ({ n, on: true })));
const CATALOG = [
  ["gmail", "Gmail", "Search, read, send and sort mail", 1],
  ["calendar", "Calendar", "See, create and move events", 1],
  ["drive", "Drive", "Find, read, upload and share files", 1],
  ["docs", "Docs", "Read, write and edit documents", 1],
  ["sheets", "Sheets", "Read and write tables", 1],
  ["notion", "Notion", "Search, read and write pages"],
  ["linear", "Linear", "Issues, projects and documents"],
  ["github", "GitHub", "Repositories, issues and pull requests"],
  ["atlassian", "Atlassian", "Jira, Confluence and Loom"],
  ["sentry", "Sentry", "Errors and what caused them"],
  ["figma", "Figma", "Read designs and their parts"],
  ["stripe", "Stripe", "Customers, products and payments"],
  ["supabase", "Supabase", "Databases and projects"],
  ["vercel", "Vercel", "Sites and their builds"],
  ["cloudflare", "Cloudflare", "Domains, workers and storage"],
  ["gitlab", "GitLab", "Projects and merge requests"],
  ["neon", "Neon", "Postgres databases"],
  ["airtable", "Airtable", "Bases and records"],
  ["monday", "Monday", "Boards and tasks"],
  ["canva", "Canva", "Create and export designs"],
  ["webflow", "Webflow", "Design and manage sites"],
  ["zapier", "Zapier", "Automations across apps"],
  ["paypal", "PayPal", "Payments and invoices"],
  ["huggingface", "HuggingFace", "Models, data and demos"],
  ["wix", "Wix", "Sites and stores"],
  ["exa", "Exa", "Search the web in depth"],
].map(([id, name, about, own]) => ({ id, name, about, own: !!own }));
const EVENTS = [
  ["ask", "Needs an answer"],
  ["allow", "Needs your permission"],
  ["done", "Finishes"],
  ["fail", "Runs into a problem"],
  ["crash", "A service stops by itself"],
  ["bell", "The terminal rings"],
  ["link", "A machine connects or drops"],
];
const KEYS = [
  [
    "Tabs",
    [
      ["New tab", "⌘T"],
      ["Close tab", "⌘W"],
      ["Reopen closed tab", "⇧⌘T"],
      ["Next tab", "⌃Tab"],
      ["Previous tab", "⌃⇧Tab"],
    ],
  ],
  [
    "Workspaces",
    [
      ["New workspace", "⇧⌘N"],
      ["Switch workspace", "⌘O"],
      ["Go home", "⇧⌘H"],
      ["Next workspace", "⌥⌘↓"],
      ["Previous workspace", "⌥⌘↑"],
    ],
  ],
  [
    "Bots and sessions",
    [
      ["New session", "⌘N"],
      ["New bot", "⌥⌘N"],
      ["Routines", "⇧⌘R"],
      ["Stop what is running", "⌘."],
    ],
  ],
  [
    "Find",
    [
      ["Search", "⌘K"],
      ["Go to file", "⌘P"],
      ["Search in files", "⇧⌘F"],
      ["Find here", "⌘F"],
    ],
  ],
  [
    "View",
    [
      ["Show or hide the sidebar", "⌘B"],
      ["Show or hide the right side", "⌘J"],
      ["Larger", "⌘+"],
      ["Smaller", "⌘-"],
      ["Actual size", "⌘0"],
    ],
  ],
  [
    "App",
    [
      ["Settings", "⌘,"],
      ["Services", "⇧⌘S"],
      ["Browser history", "⌘Y"],
    ],
  ],
];
const GH = [
  "fieldnotes/crew",
  "fieldnotes/website",
  "fieldnotes/design-tokens",
  "fieldnotes/mobile",
  "fieldnotes/api",
  "ana/dotfiles",
  "ana/lisbon-map",
  "ana/photo-sort",
  "ana/recipes",
  "fieldnotes/brand",
  "fieldnotes/infra",
  "ana/reading-list",
];
function seed(state) {
  const none = state === "new",
    busy = state === "busy",
    acct = (n, who, ws = "all", bad) => ({ id: "a" + uid(), n, who, ws, bad }),
    conn = (id, l) => ({ ...CATALOG.find((c) => c.id === id), accounts: l, tools: tools_(id) });
  return {
    login: true,
    links: true,
    quiet: "30",
    size: "Default",
    term: { font: "SF Mono", size: 13, line: 1.3, joined: "Auto" },
    all: true,
    toasts: true,
    volume: 60,
    dock: true,
    ev: Object.fromEntries(
      EVENTS.map(([k], i) => [
        k,
        { on: i < 5, sound: ["Bubble", "Bubble", "Pop up", "Thud", "Thud", "None", "None"][i] },
      ]),
    ),
    keys: {},
    keyq: "",
    keyt: "all",
    engine: "Google",
    access: "Ask first",
    sites: none
      ? []
      : [
          { n: "meet.example.com", p: { Camera: "Allow", Microphone: "Allow", Notifications: "Block" } },
          { n: "maps.example.com", p: { Location: "Allow" } },
          { n: "design.example.com", p: { Notifications: "Ask", Clipboard: "Allow" } },
        ],
    model: "Opus 5.5",
    effort: "High",
    perm: "auto",
    on: "This Mac",
    fill: "300k",
    agents: [
      {
        by: "claude",
        n: "Claude",
        v: "2.1.4",
        next: "2.2.0",
        accounts: none
          ? []
          : [
              { id: "w", n: "Work", who: "ana@fieldnotes.example", plan: "Max", first: true },
              { id: "p", n: "Personal", who: "ana@mail.example", plan: "Pro" },
            ],
      },
      {
        by: "codex",
        n: "Codex",
        v: "0.98.1",
        accounts: none ? [] : [{ id: "c", n: "Main", who: "ana@fieldnotes.example", plan: "Plus", first: true }],
      },
      ...(none
        ? []
        : [
            {
              by: "grok",
              n: "Grok",
              v: "1.4.0",
              accounts: busy ? [{ id: "g", n: "Main", who: "ana@mail.example", plan: "SuperGrok", first: true }] : [],
            },
          ]),
    ],
    conns: none
      ? []
      : [
          conn("linear", [acct("Work", "ana@fieldnotes.example", "all", true)]),
          conn("gmail", [acct("Work", "ana@fieldnotes.example"), acct("Personal", "ana@mail.example", ["w:Home"])]),
          conn("calendar", [acct("Work", "ana@fieldnotes.example")]),
          conn("github", [acct("Main", "ana")]),
          conn("drive", [acct("Work", "ana@fieldnotes.example", ["w:Crew", "w:Notes"])]),
        ],
    theirs: none
      ? []
      : [
          { n: "playwright", by: ["claude", "codex"], on: true },
          { n: "postgres", by: ["claude"], on: true },
          { n: "shadcn", by: ["codex"], on: false },
        ],
    cq: "",
    keeper: "This Mac",
    machines: [
      {
        id: "m1",
        n: "This Mac",
        os: "macOS",
        v: "0.42",
        ico: "laptop",
        up: true,
        cpu: wave(32, 22, 11, 1),
        ram: wave(32, 61, 4, 5),
        of: [10, 32],
        ws: ["w:Home", "w:Crew", "w:Furry", "w:Notes"],
        by: ["claude", "codex", ...(none ? [] : ["grok"])],
        run: none ? 0 : 3,
      },
      ...(none
        ? []
        : [
            {
              id: "m2",
              n: "Studio",
              os: "macOS",
              host: "studio.tail.example",
              v: "0.41",
              next: "0.42",
              ico: "monitor",
              up: true,
              cpu: wave(32, 48, 20, 9),
              ram: wave(32, 74, 6, 2),
              of: [16, 64],
              ws: ["w:Crew", "w:Cuddles"],
              by: ["claude", "codex"],
              run: 1,
            },
            {
              id: "m3",
              n: "Attic server",
              os: "Linux",
              host: "attic.tail.example",
              v: "0.42",
              ico: "server",
              up: false,
              seen: "3 days ago",
              ws: ["w:House"],
              by: ["claude"],
              run: 0,
            },
          ]),
    ],
    rings: [
      { by: "claude", n: "Claude", on: true },
      { by: "codex", n: "Codex", on: true },
      { by: "grok", n: "Grok", on: busy },
    ],
    every: "5",
    build: false,
  };
}
const path = (k) => {
  const p = k.split(".").slice(1);
  let o = X();
  while (p.length > 1) o = o[p.shift()];
  return [o, p[0]];
};
const PERM = { Ask: ["circle-help", "Ask"], Allow: ["check", "Allow"], Block: ["ban", "Block"] },
  SITE = { Camera: "camera", Microphone: "mic", Location: "map-pin", Notifications: "bell", Clipboard: "clipboard" };
const optsOf = (k) =>
  OPTS[k]?.() ??
  (/^x\.ev\.\w+\.sound$/.test(k)
    ? plain("None", "Pop up", "Pop down", "Thud", "Bubble", "System")
    : /^x\.sites\./.test(k)
      ? Object.entries(PERM).map(([v, [i, n]]) => [v, n, i])
      : []);
Object.assign(OPTS, {
  "x.quiet": () => [
    ["0", "Never"],
    ["7", "After 7 days"],
    ["30", "After 30 days"],
    ["90", "After 90 days"],
  ],
  "x.size": () => plain("Small", "Default", "Large"),
  "x.term.font": () => plain("SF Mono", "Menlo", "JetBrains Mono", "Fira Code"),
  "x.term.joined": () => plain("Auto", "On", "Off"),
  "x.keyt": () => [
    ["all", "All"],
    ["mine", "Changed"],
  ],
  "x.engine": () => plain("Google", "DuckDuckGo", "Bing", "Brave Search", "Kagi"),
  "x.access": () => plain("Ask first", "Always", "Never"),
  "x.model": () => MODELS.map(([by, n]) => [n, n, logo(by, 15)]),
  "x.effort": () => plain(...EFFORTS),
  "x.perm": () => [
    ["auto", "Asks if risky", "hand"],
    ["full", "Full access", "shield-alert"],
  ],
  "x.fill": () => plain("100k", "200k", "300k", "600k", "1M"),
  "x.on": () => X().machines.map((m) => [m.n, m.n, m.ico]),
  "x.keeper": () => X().machines.map((m) => [m.n, m.n, m.ico]),
  "x.every": () => [
    ["1", "Every minute"],
    ["5", "Every 5 minutes"],
    ["15", "Every 15 minutes"],
  ],
});
const TINT = { GitHub: 1, Vercel: 1, Wix: 1, Tailscale: 1, Sentry: 1, Notion: 1 },
  brand = (n, z = 18) =>
    APPS[n]
      ? `<img class="brand" src="${APPS[n]}" ${TINT[n] ? "data-mono" : ""} style="max-width:${z}px;max-height:${z}px" alt="">`
      : `<b>${esc(n[0])}</b>`;
const dots = (of, label = "More") =>
  `<button type="button" class="sq" data-pop="more" data-of="${esc(of)}" aria-haspopup="menu" aria-label="${label}" title="${label}" aria-expanded="${U.pop === "more" && U.of === of}">${ic("ellipsis")}</button>`;
const go_ = (verb, label, x = "", icon = "") =>
    `<button type="button" class="raise" data-do="${verb}" ${x}>${icon ? ic(icon, 14) : ""}${label}</button>`,
  wait = (t) => `<span class="wait">${spin}${t}</span>`,
  tag = (t, k = "") => `<span class="tag" data-t="${k}">${t}</span>`;
const step = (k, by, lo, hi, unit = "") =>
  `<span class="step"><button type="button" data-step="${k}" data-v="${-by}" aria-label="Less" ${val(k) <= lo ? "disabled" : ""}>${ic("minus", 13)}</button><em>${val(k)}${unit}</em><button type="button" data-step="${k}" data-v="${by}" aria-label="More" ${val(k) >= hi ? "disabled" : ""}>${ic("plus", 13)}</button></span>`;
const seek = (k, hint) =>
  `<label class="find">${ic("search", 15)}<input data-box="${k}" placeholder="${hint}" aria-label="${hint}" value="${esc(val(k) ?? "")}" spellcheck="false">${val(k) ? `<button type="button" class="sq" data-set="${k}" data-v="" aria-label="Clear">${ic("x", 13)}</button>` : ""}</label>`;
const tiles_ = (l) =>
  l === "all"
    ? "Every workspace"
    : !l.length
      ? "No workspace"
      : l.length === 1
        ? (D.spaces.find((w) => w.id === l[0])?.name ?? "1 workspace")
        : `${l.length} workspaces`;

/* Every page: its title, its rows, and what stands beside the title */
const PAGES = {
  general: () => [
    "General",
    "",
    sec("Layout", [
      cards(
        "look.layout",
        Object.entries(NAMES).map(([v, n]) => [v, n, `<svg viewBox="0 0 76 48">${MINI[v]}</svg>`]),
      ),
    ]) +
      sec("Style", [
        cards(
          "look.style",
          Object.entries(STYLES).map(([v, n]) => [v, n, "<i></i>"]),
        ),
        ...(S.style === "solid"
          ? []
          : [
              ln(
                "Background",
                "",
                `<span class="bgs">${Object.entries(BGS)
                  .map(
                    ([v, n]) =>
                      `<button type="button" data-bgs="${v}" title="${n}" aria-label="${n}" aria-pressed="${bg() === v}" ${v === "picture" && S.photo ? `style="background-image:url(${S.photo})"` : ""}>${v === "picture" && !S.photo ? ic("image", 14) : ""}</button>`,
                  )
                  .join("")}</span>`,
              ),
            ]),
        ln("Theme", "", seg("look.theme")),
        ln("Sidebar", "", seg("look.rail")),
        ln("Bots", "", seg("look.bots")),
      ]) +
      sec("Chats", [
        ln("Text size", "", seg("x.size")),
        ln("Delete chats nobody uses", "", pickOf("x.quiet", "Delete chats nobody uses")),
      ]) +
      sec("Terminal", [
        ln("Font", "", pickOf("x.term.font", "Font")),
        ln("Size", "", step("x.term.size", 1, 9, 24)),
        ln("Line height", "", step("x.term.line", 0.1, 1, 2)),
        ln("Join symbols like =>", "", seg("x.term.joined")),
      ]) +
      sec("Start", [
        ln("Open Crew when you log in", "Keeps routines on time", toggle("x.login", "Open Crew when you log in")),
        ln("Open links inside Crew", "", toggle("x.links", "Open links inside Crew")),
      ]),
  ],
  notifications: () => {
    const x = X(),
      off = !x.all;
    return [
      "Notifications",
      "",
      sec("", [
        ln("Notifications", "", toggle("x.all", "Notifications")),
        ln("Also inside Crew", "", toggle("x.toasts", "Also inside Crew"), { off }),
      ]) +
        sec(
          "When a chat",
          EVENTS.slice(0, 4).map(([k, n]) =>
            ln(n, "", pickOf(`x.ev.${k}.sound`, "Sound", ic("volume-2", 14)) + toggle(`x.ev.${k}.on`, n), {
              off: off || !x.ev[k].on,
              k,
            }),
          ),
        ) +
        sec(
          "When something else happens",
          EVENTS.slice(4).map(([k, n]) =>
            ln(n, "", pickOf(`x.ev.${k}.sound`, "Sound", ic("volume-2", 14)) + toggle(`x.ev.${k}.on`, n), {
              off: off || !x.ev[k].on,
              k,
            }),
          ),
        ) +
        sec("", [
          ln(
            "Volume",
            "",
            `<input type="range" data-box="x.volume" min="0" max="100" value="${x.volume}" style="--v:${x.volume}%" aria-label="Volume">`,
          ),
          ln("Count what waits for you on the Dock icon", "", toggle("x.dock", "Count on the Dock icon")),
        ]),
      { right: go_("test", "Send a test", off ? "disabled" : "", "bell") },
    ];
  },
  shortcuts: () => {
    const x = X(),
      q = x.keyq.trim().toLowerCase(),
      groups = KEYS.map(([g, l]) => [
        g,
        l.filter(
          ([n, k]) =>
            (!q || (n + " " + keyOf_(n, k)).toLowerCase().includes(q)) && (x.keyt === "all" || x.keys[n] !== undefined),
        ),
      ]).filter(([, l]) => l.length);
    return [
      "Shortcuts",
      "",
      `<div class="tool">${seek("x.keyq", "Search by name or keys")}${seg("x.keyt")}</div>` +
        (groups.map(([g, l]) => sec(g, l.map(keyRow))).join("") ||
          `<div class="empty"><b>${q ? "Nothing matches" : "Nothing changed yet"}</b></div>`),
      { right: Object.keys(x.keys).length ? go_("keysBack", "Reset all") : "" },
    ];
  },
  browser: () => {
    const x = X();
    return [
      "Browser",
      "",
      sec("", [
        ln("Search with", "", pickOf("x.engine", "Search with")),
        ln("Agents may use your tabs", "", pickOf("x.access", "Agents may use your tabs")),
      ]) +
        (x.sites.length
          ? sec(
              "Sites",
              x.sites.map((s, i) =>
                ln(
                  s.n,
                  "",
                  `<span class="perms">${Object.entries(s.p)
                    .map(
                      ([k, v]) =>
                        `<button type="button" data-pop="sel" data-of="x.sites.${i}.p.${k}" data-v="${v}" aria-haspopup="menu" title="${k}: ${PERM[v][1]}" aria-label="${k}, ${PERM[v][1]}">${ic(SITE[k], 15)}</button>`,
                    )
                    .join("")}</span>${dots("site:" + i)}`,
                  { lead: `<b>${s.n[0].toUpperCase()}</b>`, k: s.n },
                ),
              ),
            )
          : `<section class="sec"><h2>Sites</h2><div class="empty"><b>No site has asked for anything</b><p>What you allow or block shows up here.</p></div></section>`),
    ];
  },
  agents: () => {
    const x = X(),
      m = x.machines.find((n) => n.n === x.on),
      gone = ["claude", "codex", "grok", "opencode"].filter((b) => !x.agents.some((a) => a.by === b));
    return [
      "Agents",
      "",
      sec("New sessions", [
        ln("Model", "", pickOf("x.model", "Model")),
        ln("Effort", "", PLAIN[x.model] ? '<span class="mute">Fixed</span>' : pickOf("x.effort", "Effort")),
        ln("Without asking", x.perm === "full" ? "They edit and run anything" : "", pickOf("x.perm", "Without asking")),
        ln("Bots start fresh after", "", pickOf("x.fill", "Bots start fresh after")),
      ]) +
        `<section class="sec"><h2>Installed${x.machines.length > 1 ? `<span class="gap"></span>${pickOf("x.on", "Machine")}` : ""}</h2>${m.up ? x.agents.map(agentCard).join("") : `<div class="empty">${ic("power", 18)}<b>${m.n} is off</b><p>Last seen ${m.seen}.</p></div>`}</section>`,
      {
        right: gone.length
          ? `<button type="button" class="raise" data-pop="more" data-of="agent+" aria-haspopup="menu" aria-expanded="${U.pop === "more" && U.of === "agent+"}">${ic("plus", 14)}Add an agent</button>`
          : "",
      },
    ];
  },
  connectors: () =>
    U.sub === "browse"
      ? browse()
      : X().conns.find((c) => c.id === U.sub)
        ? connector(X().conns.find((c) => c.id === U.sub))
        : connectors(),
  machines: () => {
    const x = X(),
      l = x.machines;
    return [
      "Machines",
      "",
      `<div class="machs">${l.map(machine).join("")}</div>` +
        (l.length > 1
          ? sec("", [
              ln(
                "Your sign-ins live on",
                `The others use them from there, so pick one that stays on`,
                pickOf("x.keeper", "Your sign-ins live on"),
              ),
            ])
          : "") +
        sec("", [ln("Tailscale", "Connected as ana", go_("noopen", "Open"), { lead: brand("Tailscale", 16) })]),
      { right: go_("addMachine", "Add a machine", "", "plus") },
    ];
  },
  usage: () => [
    "Usage",
    "",
    usagePage(),
    { right: `<span class="mute">Updated just now</span>${btnDo("refresh", "refresh-cw", "Refresh")}` },
  ],
  about: () => {
    const x = X(),
      u = U.up ?? (U.update ? "ready" : "ok");
    return [
      "About",
      "",
      `<div class="hero">${CREW}<b>Crew</b><small>Version 0.42</small></div>` +
        sec("", [
          u === "ready"
            ? ln(
                "Version 0.43 is ready",
                "It also installs when you quit",
                `<button type="button" class="raise" data-main data-act="restart">Restart</button>`,
              )
            : ln(
                "You have the latest version",
                "Checked just now",
                U.checking ? wait("Checking") : go_("check", "Check again"),
              ),
        ]) +
        `<section class="sec"><h2>What is new</h2><div class="card">${NEWS.map(([v, d, l], i) => `<div class="news"><button type="button" data-do="news" data-id="${i}" aria-expanded="${(U.news ?? 0) === i}"><b>${v}</b><small>${d}</small>${ic("chevron-down", 14)}</button><div class="fold"><div><ul>${l.map(([k, t]) => `<li>${tag(k, k === "New" ? "new" : "mild")}<span>${t}</span></li>`).join("")}</ul></div></div></div>`).join("")}</div></section>` +
        sec(
          "",
          [
            ["book-open", "Guides"],
            ["bug", "Report a problem"],
            ["scale", "Licenses"],
          ].map(([i, n]) =>
            ln(n, "", `<span class="out_">${ic("external-link", 14)}</span>`, { lead: ic(i), go: "data-noop" }),
          ),
        ) +
        sec(
          "This build",
          [
            ["Crew", "0.42 (b41c9e2)"],
            ["Electron", "39.2"],
            ["System", "macOS 15.6, arm64"],
          ].map(([n, v]) => ln(n, "", `<span class="mute pick_">${v}</span>`)),
          { after: `<div class="more">${go_("copyBuild", "Copy all", "", "copy")}</div>` },
        ),
    ];
  },
};
const NEWS = [
  [
    "0.43",
    "Today",
    [
      ["New", "Pick the machine a session starts on"],
      ["New", "Bots on different machines can write to each other"],
      ["Better", "Workspaces open faster"],
    ],
  ],
  [
    "0.42",
    "December 14",
    [
      ["New", "Make a workspace from a GitHub repository"],
      ["Fixed", "Routines no longer run twice after a restart"],
    ],
  ],
  [
    "0.41",
    "December 2",
    [
      ["Better", "The browser remembers what you allowed"],
      ["Fixed", "Long file names wrap in the panel"],
    ],
  ],
];
const btnDo = (verb, icon, label, x = "", z = 15) =>
  `<button type="button" class="sq" data-do="${verb}" aria-label="${label}" title="${label}" ${x}>${ic(icon, z)}</button>`;
const settings = () => {
  const [h, l, b, o = {}] = PAGES[U.page]();
  return pageOf(h, l, b, o);
};

/* Shortcuts */
const keyOf_ = (n, k) => X().keys[n] ?? k,
  caps = (c) => (c.match(/Tab|[^]/gu) ?? []).map((k) => `<kbd>${k}</kbd>`).join("");
function keyRow([n, k]) {
  const c = keyOf_(n, k),
    rec = U.rec === n,
    own = X().keys[n] !== undefined,
    cl = U.clash?.n === n && U.clash;
  if (cl)
    return ln(
      n,
      `${cl.c} is taken by ${cl.by}`,
      `${go_("clashNo", "Cancel")}${go_("clashYes", "Use it here", "data-main")}`,
      { bad: true, k: n },
    );
  return ln(
    n,
    "",
    `${own ? btnDo("keyBack", "undo-2", "Back to " + k, `data-id="${esc(n)}"`, 14) : ""}<button type="button" class="keys" data-do="rec" data-id="${esc(n)}" aria-label="Change ${esc(n)}" ${rec ? "data-rec" : ""}>${rec ? "Press the keys" : c ? caps(c) : "None"}</button>`,
    { k: n },
  );
}
function pressed(e) {
  // while a shortcut listens, the keys go to it
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") {
    U.rec = null;
    return draw();
  }
  if (["Meta", "Shift", "Alt", "Control"].includes(e.key)) return;
  if (!e.metaKey && !e.altKey && !e.ctrlKey) return toast("Include ⌘, ⌥ or ⌃");
  const name =
      { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Tab: "Tab", Enter: "↩", " ": "␣" }[e.key] ??
      (/^Key|^Digit/.test(e.code) ? e.code.slice(-1) : e.key.toUpperCase()),
    c = (e.ctrlKey ? "⌃" : "") + (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "") + (e.metaKey ? "⌘" : "") + name,
    n = U.rec,
    by = KEYS.flatMap((g) => g[1]).find(([m, k]) => m !== n && keyOf_(m, k) === c);
  U.rec = null;
  if (by) U.clash = { n, c, by: by[0] };
  else setKey(n, c);
  draw();
}
const setKey = (n, c) => {
  const own = KEYS.flatMap((g) => g[1]).find((r) => r[0] === n)[1];
  if (c === own) delete X().keys[n];
  else X().keys[n] = c;
};

/* Agents: one card each, with who is signed in */
const agentCard = (a) => {
  const old = a.next && a.v !== a.next;
  return `<div class="card agent" data-k="${a.by}">${ln(a.n, a.busy ? "" : old ? `${a.v}, and ${a.next} is out` : a.v, a.busy ? wait(a.busy) : `${old ? go_("update", "Update", `data-id="${a.by}"`) : ""}${a.accounts.length ? "" : go_("signin", "Sign in", `data-main data-id="${a.by}"`)}${dots("agent:" + a.by)}`, { lead: logo(a.by, 17) })}${a.accounts.map((c) => ln(c.who, "", `${a.accounts.length > 1 && c.first ? tag("Default", "mild") : ""}<span class="mute">${c.plan}</span>${dots(`acct:${a.by}:${c.id}`)}`, { k: c.id, thin: true, go: "" })).join("")}${a.by === "claude" && a.accounts.length ? `<button type="button" class="addrow" data-do="signin" data-id="claude">${ic("plus", 14)}Add an account</button>` : ""}</div>`;
};

/* Connectors */
const bad = (c) => c.accounts.some((a) => a.bad);
function connectors() {
  const x = X(),
    l = [...x.conns].sort((a, b) => bad(b) - bad(a));
  if (!l.length)
    return [
      "Connectors",
      "",
      `<div class="empty big"><span class="fan">${["Gmail", "Calendar", "Notion", "GitHub", "Figma"].map((n) => `<i>${brand(n, 20)}</i>`).join("")}</span><b>Connect the apps you use</b><p>Sign in once, and every agent can work in them.</p>${go_("browse", "Browse", "data-main")}</div>`,
    ];
  return [
    "Connectors",
    "",
    `<div class="twos">${l.map((c) => `<button type="button" class="card conn" data-sub="${c.id}" data-k="${c.id}"><span class="box">${brand(c.name)}</span><span class="t"><b>${c.name}</b><small ${bad(c) ? "data-soon" : ""}>${bad(c) ? "Sign in again" : c.accounts.length > 1 ? `${c.accounts.length} accounts` : esc(c.accounts[0]?.who ?? "No account")}</small></span>${ic("chevron-right", 14)}</button>`).join("")}</div>` +
      (x.theirs.length
        ? sec(
            "Already in your agents",
            x.theirs.map((t, i) =>
              ln(
                t.n,
                "",
                `<span class="stack">${t.by.map((b) => logo(b, 14)).join("")}</span>${toggle(`x.theirs.${i}.on`, "Use " + t.n + " in Crew")}`,
                { lead: ic("terminal", 15), off: !t.on, k: t.n },
              ),
            ),
          )
        : ""),
    { right: go_("browse", "Browse", "", "search") },
  ];
}
function connector(c) {
  const many = c.accounts.length > 1,
    on = c.tools.flat().filter((t) => t.on).length,
    all = c.tools.flat().length;
  return [
    c.name,
    c.about,
    `<section class="sec"><h2>${many ? "Accounts" : "Account"}</h2><div class="card">${c.accounts.map((a) => ln(a.n, a.bad ? "The sign-in ended" : a.who, `${a.bad ? go_("again", "Sign in", `data-main data-id="${a.id}"`) : `<button type="button" class="raise soft_" data-do="where" data-id="${a.id}">${tiles_(a.ws)}</button>`}${dots(`capp:${c.id}:${a.id}`)}`, { k: a.id, bad: a.bad, lead: `<b>${esc(a.n[0])}</b>` })).join("")}<button type="button" class="addrow" data-do="connect" data-id="${c.id}">${ic("plus", 14)}${c.accounts.length ? "Add another account" : "Add an account"}</button></div></section>` +
      c.tools
        .map((g, i) => {
          const n = g.filter((t) => t.on).length;
          return `<section class="sec"><h2>${i ? "It can change" : "It can read"}<span class="gap"></span><span class="mute">${n === g.length ? "" : n ? `${n} of ${g.length}` : "Off"}</span><button type="button" class="sw" role="switch" data-do="group" data-id="${c.id}:${i}" aria-checked="${n > 0}" aria-label="${i ? "Everything it can change" : "Everything it can read"}"><i></i></button></h2><div class="card">${g.map((t, k) => ln(t.n, "", `<button type="button" class="sw" role="switch" data-do="tool" data-id="${c.id}:${i}:${k}" aria-checked="${t.on}" aria-label="${t.n}"><i></i></button>`, { thin: true, off: !t.on, k: t.n })).join("")}</div></section>`;
        })
        .join("") +
      sec("", [
        ln(
          "Made by",
          "",
          `<span class="mute">${c.own ? "Crew, not affiliated with Google" : c.custom ? esc(c.url) : c.name}</span>`,
        ),
        ln("Remove " + c.name, "", go_("dropConn", "Remove", `data-warn data-id="${c.id}"`)),
      ]),
    { lead: `<span class="box xl">${brand(c.name, 24)}</span>`, up: ["Connectors", ""] },
  ];
}
function browse() {
  const x = X(),
    q = x.cq.trim().toLowerCase(),
    hit = (c) => !q || (c.name + " " + c.about).toLowerCase().includes(q),
    row = (c) => {
      const has = x.conns.some((n) => n.id === c.id);
      return `<div class="card conn" data-k="${c.id}"><span class="box">${brand(c.name)}</span><span class="t"><b>${c.name}</b><small>${c.about}</small></span>${has ? `<button type="button" class="raise soft_" data-sub="${c.id}">Open</button>` : go_("connect", "Connect", `data-id="${c.id}"`)}</div>`;
    },
    a = CATALOG.filter((c) => c.own && hit(c)),
    b = CATALOG.filter((c) => !c.own && hit(c));
  return [
    "Browse",
    "",
    `<div class="tool">${seek("x.cq", "Search connectors")}</div>${a.length ? `<section class="sec"><h2>Google</h2><div class="twos">${a.map(row).join("")}</div></section>` : ""}${b.length ? `<section class="sec"><h2>${q ? "Found" : "Popular"}</h2><div class="twos">${b.map(row).join("")}</div></section>` : ""}${a.length + b.length ? "" : `<div class="empty"><b>Nothing called “${esc(x.cq.trim())}”</b><p>If you have its address, you can add it yourself.</p>${go_("custom", "Add by address")}</div>`}`,
    { up: ["Connectors", ""], right: go_("custom", "Add by address", "", "link"), wide: false },
  ];
}

/* Machines: how each one is doing, and what lives on it */
const line = (l) => {
  const W = 120,
    H = 28,
    s = W / (l.length - 1);
  return `M${l.map((v, i) => `${(i * s).toFixed(1)} ${(H - 2 - (v / 100) * (H - 4)).toFixed(1)}`).join("L")}`;
};
const spark = (id, l) =>
  `<svg class="spark" data-spark="${id}" viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden="true"><path class="fill" d="${line(l)}L120 28L0 28Z"/><path class="ink" d="${line(l)}"/></svg>`;
const ramOf = (m) => `${((m.ram.at(-1) / 100) * m.of[1]).toFixed(0)} of ${m.of[1]} GB`;
function machine(m) {
  const x = X(),
    old = m.next && m.v !== m.next,
    keeps = x.machines.length > 1 && x.keeper === m.n,
    w = m.ws.map((id) => D.spaces.find((s) => s.id === id)).filter(Boolean);
  return `<article class="card mach" data-k="${m.id}" ${m.up ? "" : "data-off"}>${ln(m.n, m.busy ? "" : !m.up ? `Off, last seen ${m.seen}` : old ? `Version ${m.v}, and ${m.next} is out` : (m.host ?? ""), `${keeps ? tag("Keeps your sign-ins", "mild") : ""}${m.busy ? wait(m.busy) : !m.up ? go_("wake", "Try again", `data-id="${m.id}"`) : old ? go_("updateM", "Update", `data-id="${m.id}"`) : ""}${dots("mach:" + m.id)}`, { lead: ic(m.ico, 17) })}
    ${m.up && !m.busy ? `<div class="load"><div><small>Processor</small><em data-now="${m.id}:cpu">${Math.round(m.cpu.at(-1))}%</em>${spark(m.id + ":cpu", m.cpu)}</div><div><small>Memory</small><em data-now="${m.id}:ram">${ramOf(m)}</em>${spark(m.id + ":ram", m.ram)}</div></div>` : ""}
    <div class="has"><span class="stack">${m.by.map((b) => `<i title="${BY[b]}">${logo(b, 15)}</i>`).join("")}</span><i class="bar_"></i><span class="tiles_">${w
      .slice(0, 5)
      .map((s) => `<i title="${esc(s.name)}">${tile(s, 22)}</i>`)
      .join(
        "",
      )}${w.length > 5 ? `<small>${w.length - 5} more</small>` : ""}</span><span class="gap"></span><small>${m.up ? (m.run ? (m.run === 1 ? "1 session working" : `${m.run} sessions working`) : "Nothing working") : ""}</small></div></article>`;
}
setInterval(() => {
  if (U?.page !== "machines" || document.hidden || calm.matches) return;
  for (const m of X().machines)
    if (m.up && !m.busy)
      for (const k of ["cpu", "ram"]) {
        const l = m[k];
        l.shift();
        const at = k === "cpu" ? (m.id === "m2" ? 48 : 22) : m.id === "m2" ? 74 : 61;
        l.push(
          Math.max(3, Math.min(97, l.at(-1) + (at - l.at(-1)) * 0.3 + (Math.random() - 0.5) * (k === "cpu" ? 26 : 4))),
        );
        const s = $(`[data-spark="${m.id}:${k}"]`),
          n = $(`[data-now="${m.id}:${k}"]`);
        if (s) {
          $(".ink", s).setAttribute("d", line(l));
          $(".fill", s).setAttribute("d", line(l) + "L120 28L0 28Z");
        }
        if (n) n.textContent = k === "cpu" ? Math.round(l.at(-1)) + "%" : ramOf(m);
      }
}, 1600);

/* Usage: what is left, and where it went. One ink: the bars are one thing, and the day under the pointer says which models it was. */
const big = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}B` : `${n.toFixed(n < 10 ? 1 : 0)}M`),
  DAYS = {},
  SPENT = {
    claude: ["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"],
    codex: ["GPT-6 Astra", "GPT-5.6 Terra"],
    grok: ["Grok 4.7"],
  };
const daysOf = (k, by) =>
  (DAYS[k] ??= Array.from({ length: 30 }, (_, i) => {
    const d = new Date(Date.now() - (29 - i) * 864e5),
      week = [0, 6].includes(d.getDay()),
      base = { claude: 62, codex: 28, grok: 9 }[by] * (k.length % 2 ? 0.4 : 1),
      t =
        i === 9 && by !== "claude"
          ? 0
          : Math.max(0, base * (week ? 0.22 : 1) * (0.62 + 0.5 * Math.abs(Math.sin(i * 1.7 + k.length)))),
      sh = [0.68, 0.24, 0.08];
    return {
      d,
      t,
      m: SPENT[by].map((n, j) => [
        n,
        t * (SPENT[by].length === 1 ? 1 : SPENT[by].length === 2 ? [0.7, 0.3][j] : sh[j]),
      ]),
    };
  }));
const dayName = (d, i) => (i === 29 ? "Today" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
function chart(k, by) {
  const l = daysOf(k, by),
    top = Math.max(...l.map((x) => x.t)),
    sum = l.reduce((a, x) => a + x.t, 0),
    u = U.day?.k === k ? U.day.i : null,
    at = u == null ? null : l[u];
  return `<div class="chart" data-chart="${k}"><header><small>${at ? dayName(at.d, u) : "Last 30 days"}</small><span class="gap"></span>${
    at
      ? at.m
          .filter((m) => m[1] > 0.05)
          .map(([n, t]) => `<span><small>${n}</small> ${big(t)}</span>`)
          .join("") || "<small>Nothing used</small>"
      : `<span>${big(sum)} <small>tokens</small></span>`
  }</header><div class="days" role="img" aria-label="Tokens by day. ${big(sum)} in 30 days, ${big(top)} on the busiest.">${l.map((x, i) => `<i data-day="${i}" ${u === i ? "data-at" : ""}><b style="height:${x.t ? Math.max(2, (x.t / top) * 100).toFixed(1) : 0}%"></b></i>`).join("")}</div><footer>${l.map((x, i) => (x.d.getDay() === 1 && i > 0 && i < 26 ? `<small style="left:${((i + 0.5) / 30) * 100}%">${dayName(x.d, i)}</small>` : "")).join("")}<small data-end>Today</small></footer></div>`;
}
const span_ = (n, [p, pace, at, warn]) =>
  `<div class="span"><div><em ${low(p)}>${p}%</em><span>left ${n}</span><span class="gap"></span><small>Resets ${/m$/.test(at) ? "at" : "on"} ${{ Mon: "Monday", Thu: "Thursday", Sun: "Sunday" }[at] ?? at}</small></div><span class="track" style="--p:${p}%;--at:${pace}%" ${low(p)} title="An even pace would leave ${pace}%"><i></i></span><small ${warn ? "data-soon" : ""}>${warn ?? (p >= pace ? "Lasts until it resets" : "A little ahead of an even pace")}</small></div>`;
function usagePage() {
  const x = X(),
    l = plans(true);
  if (S.state === "new")
    return `<div class="empty big"><b>Nothing used yet</b><p>It shows up after the first session.</p>${press("tab", "Start a session", "plus")}</div>`;
  return (
    l
      .map(
        (p) =>
          `<section class="sec"><div class="card plan" data-k="${p.by + p.who}"><header>${logo(p.by, 16)}<b>${p.name}</b>${tag(p.plan, "mild")}<span class="gap"></span><small>${p.who}</small></header><div class="spans">${span_("now", p.now)}${span_("this week", p.week)}</div>${chart(p.by + p.who, p.by)}</div></section>`,
      )
      .join("") +
    `<section class="sec"><h2>In the sidebar</h2><div class="card" data-sort="rings">${x.rings.map((r) => `<div class="ln" data-drag data-k="${r.by}" ${r.on ? "" : "data-off"}><span class="grab">${ic("grip-vertical", 14)}</span>${logo(r.by, 16)}<span class="t"><b>${r.n}</b></span><button type="button" class="sw" role="switch" data-do="ring" data-id="${r.by}" aria-checked="${r.on}" aria-label="${r.n}"><i></i></button></div>`).join("")}</div></section>` +
    sec("", [ln("Refresh", "", pickOf("x.every", "Refresh"))])
  );
}

/* The workspace's own window: the same page, smaller */
const WNAV = [
  ["general", "sliders-horizontal", "General"],
  ["repos", "git-branch", "Repositories"],
  ["connectors", "plug", "Connectors"],
  ["rules", "book-text", "Rules"],
  ["machines", "server", "Machines"],
  ["changes", "history", "Changes"],
];
const repoRow = (r, i) =>
  ln(
    r.n,
    r.state === "gone" ? "Its files were moved or deleted" : "",
    `${r.state === "copy" ? wait("Copying") : r.state === "gone" ? go_("recopy", "Copy again", `data-id="${i}"`) : ""}${btnDo("unrepo", "x", "Take out. Its files stay.", `data-id="${i}"`, 14)}`,
    { lead: r.link ? folder16(18) : brand("GitHub", 16), k: r.n, bad: r.state === "gone" },
  );
function picker() {
  // from GitHub: what you have, or an address
  const a = U.adding,
    h = home(),
    q = a.q.trim(),
    l = GH.filter((n) => n.toLowerCase().includes(q.toLowerCase())),
    url = /^(https?:\/\/|git@)|^[\w.-]+\/[\w.-]+$/.test(q) && !GH.includes(q),
    short = q.replace(/^https?:\/\/[^/]+\/|^git@[^:]+:|\.git$/g, ""),
    has = (n) => h.repos.some((r) => r.n === n),
    row = (n, note) => {
      const on = a.sel.includes(n),
        in_ = has(n);
      return `<button type="button" class="pickrow" data-do="mark" data-id="${esc(n)}" data-k="${esc(n)}" role="checkbox" aria-checked="${on || in_}" ${in_ ? "disabled" : ""}><i class="check">${on || in_ ? ic("check", 12) : ""}</i><b>${esc(n)}</b>${in_ ? "<small>Already here</small>" : note ? `<small>${note}</small>` : ""}</button>`;
    };
  return `<div class="picker"><label class="find">${ic("search", 15)}<input data-box="add.q" data-auto placeholder="Search, or paste a link" aria-label="Search, or paste a link" value="${esc(a.q)}" spellcheck="false"></label><div class="scroll">${(url ? row(short || q, "From this link") : "") + l.map((n) => row(n)).join("") || `<p class="nil">Nothing called “${esc(q)}”. You can also paste a link.</p>`}</div><footer><span class="mute">Signed in to GitHub as ana</span><span class="gap"></span>${go_("addNo", "Cancel")}${go_("addYes", a.sel.length > 1 ? `Add ${a.sel.length}` : "Add", `data-main ${a.sel.length ? "" : "disabled"}`)}</footer></div>`;
}
function wpage(p) {
  const w = space(),
    h = home(),
    x = X();
  if (p === "rules")
    return [
      "Rules",
      "Every bot and session here follows them.",
      sec("", [
        ...h.rules.map(
          (r, i) =>
            `<div class="ln rule" data-k="r${i}"><input data-box="rule.${i}" value="${esc(r)}" aria-label="Rule ${i + 1}" spellcheck="false">${btn("unrule", "x", "Remove", `data-i="${i}"`, 14)}</div>`,
        ),
        `<div class="ln rule" data-k="new"><input data-newrule placeholder="Add a rule" aria-label="Add a rule" value=""></div>`,
      ]),
    ];
  if (p === "repos") {
    if (U.adding) return ["Add from GitHub", "", picker()];
    const add = `<div class="more">${go_("addRepo", "Add from GitHub", "", "plus")}${go_("linkFolder", "Link a folder", "", "folder-plus")}</div>`;
    return [
      "Repositories",
      "",
      h.repos.length
        ? sec("", h.repos.map(repoRow), { after: add })
        : `<div class="empty big"><span class="fan"><i>${brand("GitHub", 20)}</i><i>${folder16(22)}</i></span><b>Nothing to work on yet</b><p>Bots and sessions here work on what you add.</p>${add}</div>`,
    ];
  }
  if (p === "connectors") {
    const mine = x.conns
        .flatMap((c) => c.accounts.map((a) => [c, a]))
        .filter(([, a]) => a.ws === "all" || a.ws.includes(w.id)),
      more = x.conns
        .flatMap((c) => c.accounts.map((a) => [c, a]))
        .filter(([, a]) => a.ws !== "all" && !a.ws.includes(w.id));
    return [
      "Connectors",
      "",
      (mine.length
        ? sec(
            "",
            mine.map(([c, a]) =>
              ln(
                c.name,
                a.bad ? "Sign in again" : a.who,
                `${a.bad ? go_("again", "Sign in", `data-id="${a.id}"`) : a.ws === "all" ? '<span class="mute">In every workspace</span>' : ""}${btnDo("unuse", "x", "Take out of this workspace", `data-id="${a.id}"`, 14)}`,
                { lead: brand(c.name), k: a.id, bad: a.bad },
              ),
            ),
          )
        : `<div class="empty"><b>Nothing connected here</b></div>`) +
        `<div class="more"><button type="button" class="raise" data-pop="more" data-of="use+" aria-haspopup="menu" aria-expanded="${U.pop === "more" && U.of === "use+"}">${ic("plus", 14)}Add a connector</button></div>`,
      { more },
    ];
  }
  if (p === "machines") {
    const on = x.machines.filter((m) => m.ws.includes(w.id)),
      off = x.machines.filter((m) => !m.ws.includes(w.id));
    return [
      "Machines",
      "",
      sec(
        "",
        on.map((m) =>
          ln(
            m.n,
            m.setting ? "" : m.up ? "" : "Off",
            `${m.setting ? wait("Getting ready") : m.up ? '<span class="mute">Ready</span>' : ""}${on.length > 1 ? btnDo("offMachine", "x", "Remove from this machine", `data-id="${m.id}"`, 14) : ""}`,
            { lead: ic(m.ico), k: m.id },
          ),
        ),
        {
          after: off.length
            ? `<div class="more"><button type="button" class="raise" data-pop="more" data-of="mach+" aria-haspopup="menu" aria-expanded="${U.pop === "more" && U.of === "mach+"}">${ic("plus", 14)}Add to a machine</button></div>`
            : "",
        },
      ),
    ];
  }
  if (p === "changes")
    return [
      "Changes",
      "",
      h.changes.length
        ? sec(
            "",
            h.changes.map(
              (c, i) =>
                `<div class="ln did_" data-k="c${c.id}" ${c.undone ? "data-off" : ""}><span class="box">${face({ ...(bag(U.ws).bots.find((b) => b.name === c.by) ?? { face: 17 }), what: "" }, 22)}</span><span class="t"><b>${c.by} ${c.what}</b><small>${c.was ? `<s>${esc(c.was)}</s> ` : ""}${esc(c.now)}</small></span>${c.undone ? '<span class="mute">Undone</span>' : `<small>${c.at}</small>${go_("undoIt", "Undo", `data-id="${i}"`)}`}</div>`,
            ),
          )
        : `<div class="empty"><b>No changes yet</b><p>What bots change about this workspace shows here, and you can undo it.</p></div>`,
    ];
  return [
    "General",
    "",
    sec("", [
      ln(
        "Icon",
        "",
        w.home
          ? tile(w, 32)
          : `<span class="tile face" style="--z:32px">${tile(w, 32)}</span>${press("attach", "Choose")}`,
      ),
      ...(w.home ? [] : [ln("Name", "", input("w.name", "Name"))]),
      `<div class="ln tall"><span class="t"><b>Description</b></span>${area("w.about", "Description", "What is this workspace for? Your bots read it too.", 2)}</div>`,
    ]) +
      (w.home
        ? ""
        : sec("", [
            ln("Join with another workspace", "", go_("join", "Join")),
            ln("Remove workspace", "", go_("dropWs", "Remove", "data-warn")),
          ])),
  ];
}
let backTo;
function dialog() {
  const d = $("#dialog"),
    on = dlg();
  if (!d.firstChild)
    d.innerHTML =
      '<div class="veil"></div><div class="win" role="dialog" aria-modal="true" aria-label="Workspace settings" tabindex="-1"><nav></nav><section></section></div>';
  const was = d.dataset.on === "yes";
  d.dataset.on = on ? "yes" : "no";
  const win = $(".win", d);
  win.inert = !on || !!U.flow;
  if (!on) {
    if (was) backTo?.focus?.();
    return;
  }
  const p = U.page.slice(3),
    w = space(),
    [h, l, b] = wpage(p),
    ill = home().repos.some((r) => r.state === "gone");
  put(
    $("nav", win),
    `<div class="whose">${tile(w, 24)}<b>${esc(w.name)}</b></div>${WNAV.filter(([k]) => !w.home || k !== "machines")
      .map(
        ([k, i, n]) =>
          `<button class="row" data-wp="${k}" ${p === k ? 'aria-current="page"' : ""}><span class="lead">${ic(i)}</span><b>${n}</b><span class="tail">${k === "repos" && ill ? sign("stop") : ""}</span></button>`,
      )
      .join("")}`,
  );
  put($("section", win), pageOf(h, l, b, { right: btn("shutDialog", "x", "Close") }), p + U.ws + !!U.adding);
  if (!was) {
    backTo = document.activeElement;
    win.focus({ preventScroll: true });
  }
}

/* Small windows for one question or a few steps. U.flow says which, and holds what was answered so far. */
const pickWs = (f) =>
  `<div class="card list">${[
    ["all", "Every workspace", "New ones too"],
    ["some", "Only some", ""],
  ]
    .map(
      ([v, n, s]) =>
        `<button type="button" class="pickrow" data-fl="ws" data-v="${v}" role="radio" aria-checked="${(f.ws === "all") === (v === "all")}"><i class="check round">${(f.ws === "all") === (v === "all") ? "<u></u>" : ""}</i><b>${n}</b><small>${s}</small></button>`,
    )
    .join(
      "",
    )}</div>${f.ws === "all" ? "" : `<div class="card list scroll">${D.spaces.map((w) => `<button type="button" class="pickrow" data-fl="one" data-v="${esc(w.id)}" data-k="${esc(w.id)}" role="checkbox" aria-checked="${f.ws.includes(w.id)}"><i class="check">${f.ws.includes(w.id) ? ic("check", 12) : ""}</i>${tile(w, 22)}<b>${esc(w.name)}</b></button>`).join("")}</div>`}`;
const FOUND = [
    ["Mini", "macOS", "monitor", ""],
    ["Work laptop", "macOS", "laptop", ""],
    ["Garage Pi", "Linux", "server", ""],
    ["Phone", "iOS", "server", "Not supported"],
  ],
  STEPS = ["Find it on your network", "Sign in", "Install Crew", "Start it", "Look for agents"];
const FLOWS = {
  ask: (f) => ({ h: f.h, p: f.p, yes: f.yes, red: f.red }),
  name: (f) => ({
    h: f.h,
    b: `<input class="fld" data-box="f.v" data-auto aria-label="Name" value="${esc(f.v)}" spellcheck="false">`,
    yes: "Save",
    ok: !!f.v.trim(),
  }),
  where: (f) => ({ h: `Where may ${f.n} be used?`, b: pickWs(f), yes: "Save" }),
  connect: (f) =>
    f.step === "wait"
      ? {
          h: `Continue in your browser`,
          p: `Sign in to ${f.c.name} there. This closes by itself.`,
          b: `<div class="link">${`<i>${CREW}</i>`}<span class="flow_"></span><i>${brand(f.c.name, 24)}</i></div>`,
          no: "Cancel",
        }
      : {
          h: `Connect ${f.c.name}`,
          p: "Agents will act for you there. You choose what they may do.",
          lead: brand(f.c.name, 24),
          b: pickWs(f),
          yes: "Sign in",
          ok: f.ws === "all" || f.ws.length > 0,
        },
  custom: (f) => {
    const ok = /^https:\/\/\S+\.\S{2,}/.test(f.url);
    return {
      h: "Add by address",
      b: `<input class="fld" data-box="f.url" data-auto aria-label="Address" placeholder="https://mcp.example.com" value="${esc(f.url)}" spellcheck="false"><input class="fld" data-box="f.v" aria-label="Name" placeholder="${ok ? esc(new URL(f.url).hostname.split(".").at(-2)) : "Name"}" value="${esc(f.v)}" spellcheck="false">${f.url && !ok && f.url.length > 8 ? '<p class="err">It has to start with https://</p>' : ""}`,
      yes: "Continue",
      ok,
    };
  },
  signin: (f) => ({
    h: `Sign in to ${BY[f.by]}`,
    p: "Finish in your browser. If it asks for a code, use this one.",
    b: `<button type="button" class="code" data-fl="copy"><b>${f.code}</b>${ic("copy", 14)}</button>${wait("Waiting for you")}`,
    no: "Cancel",
  }),
  machine: (f) =>
    f.step === "pick"
      ? {
          h: "Add a machine",
          p: "These are on your Tailscale network.",
          b: `<div class="card list">${FOUND.filter(([n]) => !X().machines.some((m) => m.n === n))
            .map(
              ([n, os, i, no]) =>
                `<button type="button" class="pickrow" data-fl="mach" data-v="${n}" data-k="${n}" role="radio" aria-checked="${f.v === n}" ${no ? "disabled" : ""}><i class="check round">${f.v === n ? "<u></u>" : ""}</i>${ic(i)}<b>${n}</b><small>${no || os}</small></button>`,
            )
            .join("")}</div>`,
          yes: "Set up",
          ok: !!f.v,
        }
      : {
          h: f.at >= STEPS.length ? `${f.v} is ready` : `Setting up ${f.v}`,
          b: `<ol class="steps">${STEPS.map((s, i) => `<li data-s="${i < f.at ? "done" : i === f.at ? "now" : ""}"><i>${i < f.at ? ic("check", 13) : i === f.at ? spin : ""}</i>${s}${i === 2 && f.at === 2 ? `<span class="track" style="--p:${f.pc}%"></span>` : ""}</li>`).join("")}</ol>`,
          ...(f.at >= STEPS.length ? { yes: "Done" } : { no: "Cancel" }),
        },
  join: (f) => ({
    h: `Join ${space().name} with another`,
    p: "Their sessions, bots and rules come together. No folder is moved. This cannot be undone.",
    b: `<div class="card list scroll">${D.spaces
      .filter((w) => w.id !== U.ws && !w.home)
      .map(
        (w) =>
          `<button type="button" class="pickrow" data-fl="mach" data-v="${esc(w.id)}" data-k="${esc(w.id)}" role="radio" aria-checked="${f.v === w.id}"><i class="check round">${f.v === w.id ? "<u></u>" : ""}</i>${tile(w, 22)}<b>${esc(w.name)}</b></button>`,
      )
      .join("")}</div>`,
    yes: "Join",
    ok: !!f.v,
  }),
  logs: (f) => ({
    h: f.n,
    wide: true,
    b: `<pre class="out scroll">09:41:02  started, version ${f.v}\n09:41:02  4 workspaces\n09:41:03  claude ready\n09:41:03  codex ready\n09:44:18  session started in Crew\n10:02:51  routine finished, Morning summary\n10:15:07  connected from This Mac</pre>`,
    no: "Close",
  }),
};
let flowFrom;
function flows() {
  const d = $("#flow"),
    f = U.flow,
    was = d.dataset.on === "yes";
  d.dataset.on = f ? "yes" : "no";
  if (!d.firstChild)
    d.innerHTML = '<div class="veil"></div><form class="ask_" role="dialog" aria-modal="true" tabindex="-1"></form>';
  const e = $("form", d);
  e.inert = !f;
  if (!f) {
    if (was && flowFrom?.isConnected) flowFrom.focus();
    return;
  }
  const o = FLOWS[f.k](f);
  e.dataset.wide = !!o.wide;
  e.setAttribute("aria-label", o.h);
  const fresh = put(
    e,
    `${o.lead ? `<span class="box xl">${o.lead}</span>` : ""}<h2>${esc(o.h)}</h2>${o.p ? `<p>${o.p}</p>` : ""}${o.b ? `<div class="mid">${o.b}</div>` : ""}<footer>${o.yes === "Done" ? "" : `<button type="button" class="raise" data-fl="no">${o.no ?? "Cancel"}</button>`}${o.yes ? `<button type="submit" class="raise" ${o.red ? "data-red" : "data-main"} ${o.ok === false ? "disabled" : ""}>${o.yes}</button>` : ""}</footer>`,
    f.k + (f.step ?? "") + f.id,
  );
  if (!was || fresh === "fresh") {
    if (!was) flowFrom = document.activeElement;
    const a = $("[data-auto]", e);
    (a ?? e).focus({ preventScroll: true });
    a?.select?.();
  }
}
const flow = (k, o = {}) => (U.flow = { k, id: uid(), ...o }),
  still_ = (f, ms, g) =>
    later(ms, () => {
      if (U.flow === f) {
        g();
        draw();
      }
    });
const connOf = (id) => X().conns.find((c) => c.accounts.some((a) => a.id === id)),
  acctOf = (id) =>
    X()
      .conns.flatMap((c) => c.accounts)
      .find((a) => a.id === id);
function answered(f) {
  // the button on the right of a small window
  const x = X();
  if (f.k === "ask" || f.k === "name") {
    U.flow = null;
    f.then(f.v?.trim());
  } else if (f.k === "where") {
    acctOf(f.a).ws = f.ws;
    U.flow = null;
  } else if (f.k === "logs") U.flow = null;
  else if (f.k === "connect") {
    f.step = "wait";
    still_(f, 2200, () => {
      U.flow = null;
      let c = x.conns.find((n) => n.id === f.c.id);
      const a = {
        id: "a" + uid(),
        n: c?.accounts.length ? "Personal" : "Work",
        who: c?.accounts.length ? "ana@mail.example" : "ana@fieldnotes.example",
        ws: f.ws,
      };
      if (!c) x.conns.push((c = { ...f.c, accounts: [], tools: tools_(f.c.id) }));
      c.accounts.push(a);
      if (prefs()) {
        U.page = "connectors";
        U.sub = c.id;
      }
      toast(`${c.name} is connected`);
    });
  } else if (f.k === "custom") {
    const n = f.v.trim() || new URL(f.url).hostname.split(".").at(-2);
    flow("connect", {
      c: {
        id: "c" + uid(),
        name: n[0].toUpperCase() + n.slice(1),
        about: "Added by address",
        custom: true,
        url: f.url,
      },
      ws: "all",
    });
  } else if (f.k === "machine") {
    if (f.step === "pick") {
      f.step = "run";
      f.at = 0;
      f.pc = 0;
      const go = () => {
        if (U.flow !== f) return;
        if (f.at === 2 && f.pc < 100) {
          f.pc += 20;
          draw();
          return later(160, go);
        }
        f.at++;
        draw();
        if (f.at < STEPS.length) later(520, go);
        else {
          const [n, os, ico] = FOUND.find((m) => m[0] === f.v);
          x.machines.push({
            id: "m" + uid(),
            n,
            os,
            ico,
            host: n.toLowerCase().replace(/\s/g, "-") + ".tail.example",
            v: "0.42",
            up: true,
            cpu: wave(32, 12, 6, 3),
            ram: wave(32, 38, 3, 7),
            of: [6, 16],
            ws: [],
            by: ["claude"],
            run: 0,
          });
          draw();
        }
      };
      later(700, go);
    } else U.flow = null;
  } else if (f.k === "join") {
    const i = D.spaces.findIndex((w) => w.id === f.v),
      n = D.spaces[i].name;
    bag(U.ws).sessions.push(...bag(f.v).sessions);
    D.spaces.splice(i, 1);
    U.flow = null;
    toast(`${n} is part of ${space().name} now`);
  }
}
const signIn = (by) => {
  const f = flow("signin", { by, code: "KQ7M 2XPA" }),
    a = X().agents.find((n) => n.by === by);
  still_(f, 3200, () => {
    U.flow = null;
    a.accounts.push({
      id: "n" + uid(),
      n: "New",
      who: a.accounts.length ? "ana.new@mail.example" : "ana@mail.example",
      plan: "Pro",
      first: !a.accounts.length,
    });
    toast(`Signed in to ${a.n}`);
  });
};
const work = (o, k, t, ms, done) => {
  o[k] = t;
  later(ms, () => {
    delete o[k];
    done?.();
    draw();
  });
};

/* What the buttons in settings do */
const DO = {
  test: () => toast("This is how one looks"),
  noopen: () => toast("Opens Tailscale"),
  rec: (id) => {
    U.clash = null;
    U.rec = U.rec === id ? null : id;
  },
  keyBack: (id) => {
    delete X().keys[id];
  },
  keysBack: () => {
    X().keys = {};
  },
  clashNo: () => {
    U.clash = null;
  },
  clashYes: () => {
    const c = U.clash;
    X().keys[c.by] = "";
    setKey(c.n, c.c);
    U.clash = null;
  },
  forget: (i) => {
    X().sites.splice(+i, 1);
  },
  update: (id) => {
    const a = X().agents.find((n) => n.by === id);
    work(a, "busy", "Updating", 1800, () => {
      a.v = a.next;
      toast(`${a.n} is up to date`);
    });
  },
  signin: (id) => signIn(id),
  install: (id) => {
    const a = { by: id, n: BY[id], v: "1.0.6", accounts: [] };
    X().agents.push(a);
    work(a, "busy", "Installing", 2000);
  },
  reinstall: (id) =>
    work(
      X().agents.find((n) => n.by === id),
      "busy",
      "Installing",
      1800,
    ),
  uninstall: (id) =>
    flow("ask", {
      h: `Remove ${BY[id]}?`,
      p: "Sessions that use it cannot go on until it is back.",
      yes: "Remove",
      red: 1,
      then: () => {
        X().agents = X().agents.filter((a) => a.by !== id);
      },
    }),
  signout: (id) => {
    const [by, c] = id.split(":"),
      a = X().agents.find((n) => n.by === by);
    a.accounts = a.accounts.filter((n) => n.id !== c);
    if (a.accounts[0] && !a.accounts.some((n) => n.first)) a.accounts[0].first = true;
  },
  first: (id) => {
    const [by, c] = id.split(":");
    X()
      .agents.find((n) => n.by === by)
      .accounts.forEach((n) => (n.first = n.id === c));
  },
  browse: () => {
    U.page = "connectors";
    U.sub = "browse";
  },
  up: () => {
    U.sub = null;
  },
  connect: (id) => {
    const c = X().conns.find((n) => n.id === id) ?? CATALOG.find((n) => n.id === id);
    flow("connect", { c, ws: dlg() ? [U.ws] : "all" });
  },
  custom: () => flow("custom", { url: "", v: "" }),
  where: (id) => {
    const a = acctOf(id);
    flow("where", { a: id, n: `${connOf(id).name}, ${a.n}`, ws: a.ws === "all" ? "all" : [...a.ws] });
  },
  again: (id) => {
    const a = acctOf(id);
    toast("Continue in your browser");
    later(1500, () => {
      a.bad = false;
      draw();
    });
  },
  group: (id) => {
    const [c, g] = id.split(":"),
      l = X().conns.find((n) => n.id === c).tools[g],
      on = !l.some((t) => t.on);
    l.forEach((t) => (t.on = on));
  },
  tool: (id) => {
    const [c, g, t] = id.split(":"),
      o = X().conns.find((n) => n.id === c).tools[g][t];
    o.on = !o.on;
  },
  dropConn: (id) => {
    const c = X().conns.find((n) => n.id === id);
    flow("ask", {
      h: `Remove ${c.name}?`,
      p: c.accounts.length > 1 ? "It signs out every account." : "It signs out your account.",
      yes: "Remove",
      red: 1,
      then: () => {
        X().conns = X().conns.filter((n) => n !== c);
        U.sub = null;
      },
    });
  },
  renameAcct: (id) => {
    const a = acctOf(id);
    flow("name", { h: "Rename account", v: a.n, then: (v) => (a.n = v) });
  },
  dropAcct: (id) => {
    const c = connOf(id);
    c.accounts = c.accounts.filter((a) => a.id !== id);
  },
  unuse: (id) => {
    const a = acctOf(id);
    a.ws = (a.ws === "all" ? D.spaces.map((w) => w.id) : a.ws).filter((w) => w !== U.ws);
  },
  use: (id) => {
    const a = acctOf(id);
    if (a.ws !== "all") a.ws.push(U.ws);
  },
  addMachine: () => flow("machine", { step: "pick", v: "" }),
  updateM: (id) => {
    const m = X().machines.find((n) => n.id === id),
      go = () =>
        work(m, "busy", "Updating", 2200, () => {
          m.v = m.next;
          toast(`${m.n} is up to date`);
        });
    m.run
      ? flow("ask", {
          h: `Update ${m.n}?`,
          p:
            m.run === 1
              ? "A session is working there, and its turn stops."
              : `${m.run} sessions are working there, and their turns stop.`,
          yes: "Update",
          then: go,
        })
      : go();
  },
  wake: (id) => {
    const m = X().machines.find((n) => n.id === id);
    work(m, "busy", "Looking for it", 1500, () => toast(`${m.n} is still off`));
  },
  restartM: (id) =>
    work(
      X().machines.find((n) => n.id === id),
      "busy",
      "Restarting",
      1800,
    ),
  logs: (id) => {
    const m = X().machines.find((n) => n.id === id);
    flow("logs", { n: m.n, v: m.v });
  },
  renameM: (id) => {
    const m = X().machines.find((n) => n.id === id);
    flow("name", {
      h: "Rename machine",
      v: m.n,
      then: (v) => {
        if (X().keeper === m.n) X().keeper = v;
        if (X().on === m.n) X().on = v;
        m.n = v;
      },
    });
  },
  dropM: (id) => {
    const m = X().machines.find((n) => n.id === id);
    if (X().keeper === m.n)
      return flow("ask", {
        h: "Move your sign-ins first",
        p: `They live on ${m.n}. Pick another machine for them, then remove this one.`,
        yes: "Got it",
        then: () => {},
      });
    flow("ask", {
      h: `Remove ${m.n}?`,
      p: "Its files stay where they are.",
      yes: "Remove",
      red: 1,
      then: () => {
        X().machines = X().machines.filter((n) => n !== m);
        if (X().on === m.n) X().on = X().machines[0].n;
      },
    });
  },
  refresh: () => toast("Up to date"),
  ring: (id) => {
    const l = X().rings,
      r = l.find((n) => n.by === id);
    if (r.on && l.filter((n) => n.on).length === 1) return toast("Keep at least one");
    r.on = !r.on;
  },
  check: () => {
    U.checking = true;
    later(1200, () => {
      U.checking = false;
      draw();
    });
  },
  news: (i) => {
    U.news = (U.news ?? 0) === +i ? -1 : +i;
  },
  copyBuild: () => {
    navigator.clipboard?.writeText("Crew 0.42 (b41c9e2), Electron 39.2, macOS 15.6 arm64").catch(() => {});
    toast("Copied");
  },
  addRepo: () => {
    U.adding = { q: "", sel: [] };
  },
  addNo: () => {
    U.adding = null;
  },
  mark: (n) => {
    const l = U.adding.sel,
      i = l.indexOf(n);
    i < 0 ? l.push(n) : l.splice(i, 1);
  },
  addYes: () => {
    const h = home();
    for (const n of U.adding.sel) {
      const r = { n, state: "copy" };
      h.repos.push(r);
      later(1400 + h.repos.length * 300, () => {
        r.state = "";
        draw();
      });
    }
    U.adding = null;
  },
  linkFolder: () => {
    const h = home();
    h.repos.push({
      n: `~/Documents/${["notes", "contracts", "photos", "drafts"][h.repos.length % 4]}`,
      link: true,
      state: "",
    });
  },
  unrepo: (i) => {
    home().repos.splice(+i, 1);
  },
  recopy: (i) => {
    const r = home().repos[+i];
    r.state = "copy";
    later(1600, () => {
      r.state = "";
      draw();
    });
  },
  offMachine: (id) => {
    const m = X().machines.find((n) => n.id === id);
    flow("ask", {
      h: `Remove ${space().name} from ${m.n}?`,
      p: "What works there stops. No files are deleted.",
      yes: "Remove",
      red: 1,
      then: () => {
        m.ws = m.ws.filter((w) => w !== U.ws);
      },
    });
  },
  onMachine: (id) => {
    const m = X().machines.find((n) => n.id === id);
    m.ws.push(U.ws);
    work(m, "setting", true, 1800);
  },
  undoIt: (i) => {
    const c = home().changes[+i];
    c.undone = true;
    c.undo?.();
  },
  join: () => flow("join", { v: "" }),
  dropWs: () =>
    flow("ask", {
      h: `Remove ${space().name}?`,
      p: "Its bots and sessions go. Its folders stay where they are.",
      yes: "Remove",
      red: 1,
      then: () => {
        U.page = null;
        const i = D.spaces.findIndex((w) => w.id === U.ws);
        D.spaces.splice(i, 1);
        go(D.spaces[Math.max(0, i - 1)].id);
      },
    }),
};
/* The three dots, and the plus buttons that choose from a few */
const doi = (verb, id, icon, n, warn) =>
  `<button class="item" data-do="${verb}" data-id="${esc(id)}" role="menuitem" ${warn ? "data-warn" : ""}><span class="lead">${icon.startsWith("<") ? icon : ic(icon, 15)}</span><b>${esc(n)}</b></button>`;
const MENU = {
  site: (i) => doi("forget", i, "trash-2", "Forget this site", 1),
  "agent+": () =>
    ["claude", "codex", "grok", "opencode"]
      .filter((b) => !X().agents.some((a) => a.by === b))
      .map((b) => doi("install", b, logo(b, 15), BY[b]))
      .join(""),
  agent: (by) =>
    doi("reinstall", by, "refresh-cw", "Install again") + "<hr>" + doi("uninstall", by, "trash-2", "Remove", 1),
  acct: (by, id) => {
    const a = X().agents.find((n) => n.by === by),
      c = a.accounts.find((n) => n.id === id);
    return (
      (a.accounts.length > 1 && !c.first ? doi("first", `${by}:${id}`, "check", "Make default") : "") +
      doi("signout", `${by}:${id}`, "log-out", "Sign out")
    );
  },
  capp: (c, id) =>
    doi("where", id, "layout-grid", "Workspaces") +
    doi("renameAcct", id, "pencil", "Rename") +
    "<hr>" +
    doi("dropAcct", id, "log-out", "Sign out", 1),
  mach: (id) => {
    const m = X().machines.find((n) => n.id === id),
      here = m.n === "This Mac";
    return (
      (here ? "" : doi("renameM", id, "pencil", "Rename")) +
      doi("logs", id, "scroll-text", "See its log") +
      (m.up ? doi("restartM", id, "rotate-cw", "Restart Crew there") : "") +
      (here ? "" : "<hr>" + doi("dropM", id, "trash-2", "Remove", 1))
    );
  },
  "mach+": () =>
    X()
      .machines.filter((m) => !m.ws.includes(U.ws))
      .map((m) => doi("onMachine", m.id, m.ico, m.n))
      .join(""),
  "use+": () => {
    const l = X()
      .conns.flatMap((c) => c.accounts.map((a) => [c, a]))
      .filter(([, a]) => a.ws !== "all" && !a.ws.includes(U.ws));
    return (
      l
        .map(
          ([c, a]) =>
            `<button class="item" data-do="use" data-id="${a.id}"><span class="lead">${brand(c.name, 15)}</span><b>${c.name}</b><small>${esc(a.n)}</small></button>`,
        )
        .join("") +
      (l.length ? "<hr>" : "") +
      doi("browse", "", "search", "Browse connectors")
    );
  },
};
const moreMenu = () => {
  const [k, ...a] = U.of.split(":");
  return MENU[k]?.(...a) ?? "";
};
/* What the search in settings knows, by page */
const INDEX = {
  general: [
    "Layout",
    "Style",
    "Background",
    "Theme",
    "Sidebar",
    "Bots",
    "Text size",
    "Delete chats nobody uses",
    "Font",
    "Line height",
    "Open Crew when you log in",
    "Open links inside Crew",
  ],
  notifications: [
    "Notifications",
    "Also inside Crew",
    ...EVENTS.map((e) => e[1]),
    "Volume",
    "Count what waits for you on the Dock icon",
  ],
  shortcuts: KEYS.flatMap((g) => g[1].map((r) => r[0])),
  browser: ["Search with", "Agents may use your tabs", "Sites"],
  agents: ["Model", "Effort", "Without asking", "Bots start fresh after", "Claude", "Codex", "Grok"],
  connectors: ["Gmail", "Calendar", "Drive", "GitHub", "Linear"],
  machines: ["Your sign-ins live on", "Tailscale", "This Mac"],
  usage: ["Refresh", "In the sidebar"],
  about: ["What is new", "Report a problem", "Licenses", "This build"],
};
