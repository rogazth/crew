// Seeds a HEAVY, isolated profile for performance work: the same shape as a real,
// busy install (many sessions, long transcripts, bots, worktrees, processes), at
// two tiers, deterministic (a fixed PRNG: the same tier is the same bytes).
//
//   node scripts/seed-heavy.mjs                    → tier "real" in .perf/profile-real
//   CREW_SEED_SCALE=stress node scripts/seed-heavy.mjs   → tier "stress" in .perf/profile-stress
//   CREW_USER_DATA=/some/dir node scripts/seed-heavy.mjs
//
// real   = the counts calibrated from a real profile (see .perf/calibration.md):
//          crew 576 sessions / 52.7k blocks, cuddles 220 / 39.4k, knowhub 52 / 10k, plus
//          three smaller workspaces and Home.
// stress = 2.5x the sessions, worktrees and tabs of the three heavy workspaces,
//          2x their giant bot transcripts.
//
// Re-running wipes the directory. Build the daemon first: cargo build -p crewd.
// Never touches the user's own data: it only writes under CREW_USER_DATA.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;
const TIER = process.env.CREW_SEED_SCALE === "stress" ? "stress" : "real";
const DATA = process.env.CREW_USER_DATA || join(REPO, ".perf", `profile-${TIER}`);
const REPOS = join(DATA, "repos");
const TREES = join(DATA, "worktrees");
const HOME_DIR = join(DATA, "home");
const K = TIER === "stress" ? 2.5 : 1;

if (!existsSync(join(REPO, "target/debug/crewd"))) {
  console.error("seed-heavy: target/debug/crewd is missing. Build it with: cargo build -p crewd");
  process.exit(1);
}

rmSync(DATA, { recursive: true, force: true });
mkdirSync(REPOS, { recursive: true });
mkdirSync(TREES, { recursive: true });
mkdirSync(HOME_DIR, { recursive: true });

// ---------- deterministic randomness ----------

let seedState = 0x9e3779b9;
function rand() {
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
/** Standard normal by Box-Muller. */
function normal() {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}
/** A log-normal size with this median and sigma, clamped. */
const lognormal = (median, sigma, min, max) => Math.min(max, Math.max(min, Math.round(median * Math.exp(sigma * normal()))));

// ---------- git ----------

const gitEnv = {
  ...process.env,
  HOME: HOME_DIR,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Crew",
  GIT_AUTHOR_EMAIL: "crew@example.com",
  GIT_COMMITTER_NAME: "Crew",
  GIT_COMMITTER_EMAIL: "crew@example.com",
};
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: gitEnv, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();

function write(dir, files) {
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), contents);
  }
}
const lines = (n, prefix) => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join("\n") + "\n";

function makeRepo(name, fileCount) {
  const dir = join(REPOS, name);
  mkdirSync(dir, { recursive: true });
  const files = { "README.md": `# ${name}\n\nA seeded project.\n` };
  for (let i = 0; i < fileCount; i++) files[`src/module${i % 12}/file${i}.ts`] = lines(40 + (i % 60), `export const v${i} = `);
  write(dir, files);
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "--message", "initial");
  return dir;
}

function makeTree(repo, name, branch) {
  const dir = join(TREES, name, branch);
  git(repo, "worktree", "add", "--quiet", "-b", branch, dir, "HEAD");
  write(dir, { [`src/wip-${branch}.ts`]: lines(30, "// wip"), "README.md": `# ${name}\n\nedited on ${branch}\n` });
  return dir;
}

// ---------- the calibrated shape (counts from .perf/calibration.md) ----------

// chat = sessions the user types in (DB kind "terminal"), child = subagents, bot = bot chats.
// p50/p95/max are blocks per session; `giant` are bot transcripts that are a size of their own.
const SHAPE = [
  { key: "crew", name: "crew", files: 400, chat: 508, child: 68, bots: 0, procs: 2, trees: 16, tabs: 6, giant: [], totalBlocks: 52704, p50: 50, p95: 321, max: 858 },
  { key: "cuddles", name: "cuddles", files: 220, chat: 91, child: 128, bots: 1, procs: 10, trees: 0, tabs: 6, giant: [7889], totalBlocks: 39384, p50: 75, p95: 544, max: 914 },
  { key: "knowhub", name: "KnowHub V2", files: 90, chat: 40, child: 11, bots: 1, procs: 3, trees: 0, tabs: 4, giant: [3403], totalBlocks: 10004, p50: 110, p95: 306, max: 457 },
  { key: "furryapp", name: "furryapp", files: 60, chat: 44, child: 14, bots: 1, procs: 6, trees: 0, tabs: 4, giant: [], totalBlocks: 4898, p50: 29, p95: 281, max: 344 },
  { key: "website", name: "furryapp-website", files: 30, chat: 29, child: 0, bots: 0, procs: 5, trees: 0, tabs: 1, giant: [], totalBlocks: 2301, p50: 59, p95: 312, max: 332 },
];
const HEAVY = new Set(["crew", "cuddles", "knowhub"]);

function scaled(w) {
  if (!HEAVY.has(w.key)) return w;
  return {
    ...w,
    chat: Math.round(w.chat * K),
    child: Math.round(w.child * K),
    procs: Math.round(w.procs * (K === 1 ? 1 : 2)),
    trees: Math.round(w.trees * K),
    tabs: Math.round(w.tabs * (K === 1 ? 1 : 2)),
    giant: w.giant.map((n) => Math.round(n * (K === 1 ? 1 : 2))),
    totalBlocks: Math.round(w.totalBlocks * K),
  };
}

/** Blocks per session: a log-normal fitted to the calibrated p50/p95, scaled to the calibrated total. */
function blockCounts(count, total, p50, p95, max) {
  if (count === 0) return [];
  const sigma = Math.log(p95 / p50) / 1.645;
  const raw = Array.from({ length: count }, (_, i) => p50 * Math.exp(sigma * quantile((i + 0.5) / count)));
  const sum = raw.reduce((a, b) => a + b, 0);
  const factor = total / sum;
  return raw.map((n) => Math.max(2, Math.min(max, Math.round(n * factor))));
}
/** Inverse normal CDF (Acklam). */
function quantile(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---------- transcript content ----------

const WORDS = "the a to of and in for with this that it is on we can will from add use make check update change file code test build run fix handle state session render list tab panel stream event value config page query result error type model hook store lookup cache layout fetch props memo effect".split(" ");
const sentence = (n) => {
  const words = Array.from({ length: n }, () => pick(WORDS));
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return `${words.join(" ")}.`;
};
const paragraph = (sentences) => Array.from({ length: sentences }, () => sentence(between(6, 16))).join(" ");
const PATHS = ["src/App.tsx", "src/lib/store.ts", "src/chrome/TabBar.tsx", "src/hooks/useSessions.ts", "crates/crew-core/src/session.rs", "src/surfaces/TurnChat.tsx", "package.json", "src/lib/api.ts", "README.md", "src/index.css"];
const CODE = (n) =>
  Array.from({ length: n }, (_, i) => `  const value${i} = await load(${i}, { cache: ${i % 2 === 0}, key: "k${i}" }); // ${sentence(4)}`).join("\n");

/** An assistant reply: prose, sometimes a list, a code fence or a table. Median ~400 B, heavy tail. */
function assistantText() {
  const size = lognormal(380, 0.9, 40, 24000);
  const parts = [];
  let used = 0;
  while (used < size) {
    const roll = rand();
    let part;
    if (roll < 0.55) part = paragraph(between(1, 4));
    else if (roll < 0.75) part = Array.from({ length: between(2, 6) }, () => `- ${sentence(between(4, 12))}`).join("\n");
    else if (roll < 0.92) part = "```ts\n" + CODE(between(3, 14)) + "\n```";
    else part = "| name | value | note |\n| --- | --- | --- |\n" + Array.from({ length: between(2, 6) }, (_, i) => `| k${i} | ${between(1, 999)} | ${sentence(3)} |`).join("\n");
    parts.push(part);
    used += part.length;
  }
  return parts.join("\n\n");
}
const userText = () => paragraph(between(1, 6)).slice(0, lognormal(300, 1, 20, 24000));
const reasoningText = () => paragraph(between(2, 9));

let calls = 0;
const toolBlock = () => {
  const roll = rand();
  const callId = `call-${++calls}`;
  const base = { callId, status: "completed" };
  const path = pick(PATHS);
  if (roll < 0.34) return { role: "tool", tool: { ...base, name: "Read", title: `Read ${path}`, detail: { kind: "file", path, lineStart: 1, lineEnd: between(20, 400) } } };
  if (roll < 0.58) {
    // A few are enormous (a test run's whole log): the calibrated maximum tool block is 1.29 MB.
    const giant = rand() < 0.02;
    const output = Array.from({ length: giant ? lognormal(2200, 0.9, 200, 20000) : lognormal(30, 1.25, 1, 4000) }, (_, i) => `${pick(WORDS)} ${i + 1}: ${sentence(between(3, 12))}`).join("\n");
    const command = pick(["npm test", "git status --short", "npx tsc --noEmit", "cargo check -p crew-core", "ls -la src", "git diff --stat", "npm run lint"]);
    return { role: "tool", tool: { ...base, name: "Bash", title: `Run ${command}`, detail: { kind: "command", command, exitCode: rand() < 0.88 ? 0 : 1, output } } };
  }
  if (roll < 0.77) {
    const before = lines(lognormal(14, 1.1, 1, 900), "  const old =");
    const after = lines(lognormal(18, 1.1, 1, 1000), "  const next =");
    return { role: "tool", tool: { ...base, name: "Edit", title: `Edit ${path}`, detail: { kind: "edit", path, added: between(1, 60), removed: between(0, 30), hunks: [{ before, after }] } } };
  }
  if (roll < 0.9) return { role: "tool", tool: { ...base, name: "Grep", title: `Search ${pick(WORDS)}`, detail: { kind: "search", query: pick(WORDS), matches: between(0, 90) } } };
  return {
    role: "tool",
    tool: { ...base, name: "TodoWrite", title: "Todos", detail: { kind: "todo", items: Array.from({ length: between(3, 8) }, (_, i) => ({ text: sentence(4), status: i < 2 ? "completed" : i < 4 ? "inProgress" : "pending" })) } },
  };
};

/** A turn is a user prompt, some reasoning, runs of tool calls with a note between, and a reply. */
function transcriptBlocks(count) {
  const blocks = [];
  while (blocks.length < count) {
    blocks.push({ role: "user", text: userText() });
    if (rand() < 0.2) blocks.push({ role: "reasoning", text: reasoningText() });
    const steps = lognormal(9, 0.8, 1, 60);
    for (let i = 0; i < steps && blocks.length < count; i++) {
      blocks.push(toolBlock());
      if (rand() < 0.16) blocks.push({ role: "assistant", text: assistantText() });
    }
    blocks.push({ role: "assistant", text: assistantText() });
    if (rand() < 0.02) blocks.push({ role: "system", text: sentence(between(5, 20)) });
  }
  return blocks.slice(0, count);
}

// ---------- the daemon ----------

const daemon = spawn(join(REPO, "target/debug/crewd"), [`--data-dir=${DATA}`], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, HOME: HOME_DIR, PATH: "/usr/local/bin:/usr/bin:/bin", CREW_SANDBOX: "1", CREW_MISSING_PROVIDERS: "claude,codex,opencode,grok" },
});
daemon.stderr.on("data", (chunk) => process.env.SEED_VERBOSE && process.stderr.write(`[crewd] ${chunk}`));
const info = await new Promise((resolve, reject) => {
  let buffer = "";
  daemon.stdout.on("data", (chunk) => {
    buffer += chunk;
    if (buffer.includes("\n")) resolve(JSON.parse(buffer.split("\n")[0]));
  });
  daemon.on("exit", (code) => reject(new Error(`crewd exited ${code}`)));
});

async function connect(url, token) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.send(JSON.stringify({ auth: token }));
  let nextId = 1;
  const pending = new Map();
  socket.addEventListener("message", (message) => {
    const parsed = JSON.parse(message.data);
    if (parsed.id === undefined || !pending.has(parsed.id)) return;
    const { resolve, reject } = pending.get(parsed.id);
    pending.delete(parsed.id);
    parsed.ok ? resolve(parsed.result) : reject(new Error(parsed.error));
  });
  const call = (method, params = {}) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
  return { rpc: call, close: () => socket.close() };
}
const { rpc, close } = await connect(info.url, info.token);

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const now = Date.now();
const sql = [];
const q = (text) => `'${String(text).replaceAll("'", "''")}'`;

// Scripts the seeded process definitions run: they log once a second, like a dev server does.
const PROCESS_SCRIPT = `setInterval(() => console.log(new Date().toISOString() + " tick " + Math.random().toString(36).slice(2, 8)), 1000);\n`;

const plan = [];
for (const base of SHAPE) {
  const w = scaled(base);
  const dir = makeRepo(w.key, w.files);
  write(dir, { "scripts/tick.mjs": PROCESS_SCRIPT });
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "--message", "tick script");
  const workspace = await rpc("workspace_create", { name: w.name, path: dir });
  const trees = Array.from({ length: w.trees }, (_, i) => makeTree(dir, w.key, `story-${i + 1}`));
  const processes = [];
  for (let i = 0; i < w.procs; i++) {
    const made = await rpc("process_create", { workspaceId: workspace.id, name: `${pick(["Web", "API", "Worker", "Docs", "Storybook", "Tests", "Queue", "Tunnel", "Cron", "Lint"])} ${i + 1}`, command: "node scripts/tick.mjs", env: {}, autoRestart: false });
    processes.push(made.id);
  }
  // The first processes of each heavy workspace run during the benchmark (see scripts/perf).
  plan.push({ w, dir, workspace, trees, processes });
}

// Sessions: bots first, then chats and children; giants are bots' transcripts.
const sessionRows = [];
let order = 0;
const providers = ["claude", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "claude", "opencode", "grok", "codex"];
for (const entry of plan) {
  const { w, workspace, trees } = entry;
  const bots = [];
  for (let i = 0; i < w.bots; i++) {
    const made = await rpc("session_create", { workspaceId: workspace.id, kind: "bot", name: pick(["Planner", "Reviewer", "Scribe", "Indicator"]) + ` ${i + 1}`, provider: "claude", model: "", description: sentence(8), autonomy: "ask", worktree: null });
    bots.push(made);
    sessionRows.push({ id: made.id, ws: w.key, kind: "bot", blocks: w.giant[i] ?? 300, provider: "claude", tree: false });
  }
  const chatCounts = blockCounts(w.chat + w.child, w.totalBlocks - w.giant.reduce((a, b) => a + b, 0), w.p50, w.p95, w.max);
  // The biggest sessions go to the oldest ones so recency and size are independent, like a real list.
  const shuffled = chatCounts.map((n) => ({ n, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.n);
  const parents = [];
  for (let i = 0; i < w.chat + w.child; i++) {
    const isChild = i >= w.chat;
    const inTree = trees.length > 0 && rand() < 0.25;
    const provider = pick(providers);
    const made = await rpc("session_create", {
      workspaceId: workspace.id,
      kind: "terminal",
      name: `${isChild ? "Subagent" : "Session"} ${i + 1}: ${sentence(3).slice(0, 30)}`,
      provider,
      model: "",
      description: "",
      autonomy: "ask",
      worktree: inTree ? pick(trees) : null,
    });
    if (!isChild) parents.push(made.id);
    sessionRows.push({ id: made.id, ws: w.key, kind: isChild ? "child" : "chat", blocks: shuffled[i], parent: isChild ? null : undefined, tree: inTree, provider });
  }
  // Children hang off a chat of the same workspace.
  for (const row of sessionRows) if (row.ws === w.key && row.kind === "child") row.parent = parents[order++ % Math.max(1, parents.length)];
  entry.bots = bots;
}

// Tabs and the active workspace.
for (const entry of plan) {
  const { w, workspace } = entry;
  const mine = sessionRows.filter((s) => s.ws === w.key && s.parent === undefined);
  // The biggest transcripts open first: a tab is where the user is reading.
  const open = mine.sort((a, b) => b.blocks - a.blocks).slice(0, w.tabs);
  entry.openTabs = open.map((s) => s.id);
  await rpc("state_set", {
    key: `tabs:${workspace.id}`,
    value: JSON.stringify({
      tabs: open.map((s) => ({ id: `session:${s.id}`, kind: "session", sessionId: s.id })),
      activeId: `session:${open[0]?.id}`,
    }),
  });
}
await rpc("active_workspace_set", { id: plan[0].workspace.id });

close();
daemon.kill("SIGTERM");
await new Promise((resolve) => daemon.on("exit", resolve));

// ---------- straight to the database: shapes, times, transcripts ----------

function flush() {
  const body = sql.splice(0).join("\n");
  const db = new DatabaseSync(join(DATA, "crew.sqlite3"));
  try {
    db.exec(`PRAGMA trusted_schema = ON;\nBEGIN;\n${body}\nCOMMIT;`);
  } finally {
    db.close();
  }
}
let totalBlocks = 0;
let hugeTool = null;
for (const row of sessionRows) {
  const age = Math.floor(Math.pow(rand(), 1.8) * 60 * DAY);
  const updated = now - age;
  const status = row.kind === "child" && rand() < 0.35 ? "exited" : "idle";
  sql.push(`UPDATE sessions SET updated_at = ${updated}, created_at = ${updated - 3 * 60 * MIN}, status = ${q(status)}${row.kind === "child" ? `, kind = 'child', parent_id = ${q(row.parent)}` : ""} WHERE id = ${q(row.id)};`);
  const blocks = transcriptBlocks(row.blocks);
  if (!hugeTool && row.kind === "chat" && row.ws === "crew" && blocks.length > 120) {
    // The calibrated maximum tool block: 1.29 MB of command output, in the 100th block.
    const at = 100;
    const out = Array.from({ length: 16000 }, (_, i) => `${pick(WORDS)} ${i + 1}: ${sentence(between(6, 14))}`).join("\n").slice(0, 1_290_000);
    blocks[at] = { role: "tool", tool: { callId: "call-huge", name: "Bash", title: "Run npm test", status: "completed", detail: { kind: "command", command: "npm test", exitCode: 1, output: out } } };
    hugeTool = { sessionId: row.id, pos: at + 1 };
  }
  totalBlocks += blocks.length;
  let at = updated - blocks.length * 20_000;
  blocks.forEach((block, index) => {
    const { role, text = "", ...extra } = block;
    at += 20_000;
    sql.push(
      `INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (${q(row.id)}, ${index + 1}, ${q(`seed-${row.id}-${index + 1}`)}, ${q(role)}, ${q(text)}, ${at}, ${q(JSON.stringify(extra))});`,
    );
  });
  // Flush in slices: one big string would not fit memory at the stress tier.
  if (sql.length > 20000) flush();
}
flush();

// What scripts/perf needs to know about the profile.
const manifest = {
  tier: TIER,
  dir: DATA,
  home: HOME_DIR,
  heavy: plan
    .filter((p) => HEAVY.has(p.w.key))
    .map((p) => ({ key: p.w.key, id: p.workspace.id, name: p.w.name, path: p.dir, processes: p.processes, openTabs: p.openTabs, bots: p.bots.map((b) => b.id) })),
  all: plan.map((p) => ({ key: p.w.key, id: p.workspace.id, name: p.w.name, sessions: sessionRows.filter((s) => s.ws === p.w.key).length })),
  sessions: sessionRows.length,
  blocks: totalBlocks,
  hugeTool,
  // Chats by size, per workspace, for scenarios that pick a transcript of a given length.
  bySize: Object.fromEntries(plan.map((p) => [p.w.key, sessionRows.filter((s) => s.ws === p.w.key && s.parent === undefined).sort((a, b) => a.blocks - b.blocks).map((s) => ({ id: s.id, blocks: s.blocks, kind: s.kind, provider: s.provider, tree: s.tree }))])),
};
writeFileSync(join(DATA, "perf-manifest.json"), JSON.stringify(manifest, null, 2));
// The database as seeded, to put back before each scenario: a run streams turns into it.
{
  const db = new DatabaseSync(join(DATA, "crew.sqlite3"));
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  for (const ext of ["-wal", "-shm"]) rmSync(join(DATA, `crew.sqlite3${ext}`), { force: true });
  copyFileSync(join(DATA, "crew.sqlite3"), join(DATA, "crew.sqlite3.pristine"));
}
const mb = (statSync(join(DATA, "crew.sqlite3")).size / 1048576).toFixed(0);
console.log(`seed-heavy (${TIER}): ${plan.length} workspaces, ${sessionRows.length} sessions, ${totalBlocks} blocks, db ${mb} MB, in ${DATA}`);
