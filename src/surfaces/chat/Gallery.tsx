// DEV ONLY — every widget the transcript draws, on one page, with made-up blocks: `?widgets` in a dev build.
import { preloadHighlighter } from "@pierre/diffs";
import { use, useEffect, useMemo, useState } from "react";
import { choicePicks, openChoices, type Answers, type ApprovalDecision, type Block } from "../../lib/blocks";
import { RESUMED_NOTE } from "../../lib/auth";
import { THEME } from "../../lib/highlighting";
import { dmTurns, foldTurns, groupRows, quietNarration } from "../../lib/transcriptRows";
import type { Session } from "../../lib/types";
import { access } from "../../lib/browser/access";
import { AlwaysAllow, ChatContext, ChatSessionContext, ChoiceContext, LetterContext, QueueContext, type ChoiceScope, type LetterScope } from "./context";
import type { QueueScope } from "./Queue";
import { Rows } from "./Rows";
import { PromptEditor } from "./PromptEditor";
import { useAgentIcons } from "../../hooks/useAgentIcons";
import { mentionKind } from "./mentionTarget";

const now = Date.now();
const at = (minutesAgo: number) => now - minutesAgo * 60_000;
const ask = (id: string, text: string): Block => ({ id, role: "user", text, at: at(3) });

type Example = {
  /** The heading a run of examples sits under: a provider, or what kind of widget. */
  group: string;
  title: string;
  note?: string;
  provider?: string;
  /** Drawn as a bot's chat. */
  bot?: boolean;
  /** The CLI offers no "don't ask again". */
  noAlways?: boolean;
  blocks: Block[];
  /** The session waits on the person's leave to use their browser for this. */
  browser?: { tab?: string; title: string; url: string };
  /** The chat knows the bots, sessions and worktrees `REF_AGENTS` names, and absolute paths, so references draw as they do in a real chat. */
  refs?: boolean;
  /** The chat is this party's, and its letters are drawn as a real chat's: who wrote to whom, in a row each or a run in one line. */
  owner?: { id: string; name: string };
  /** The sessions the chat knows, in place of `REF_AGENTS`: an example whose agents change as it plays. */
  agents?: readonly Session[];
  /** The chat is at work: its last rows are its live edge. */
  working?: boolean;
  /** Played out in time (`LiveStarts`), with a button to play it again. */
  live?: boolean;
};


/** One approval as a provider actually raises it: the `name`, `title` and `input` its driver emits (crates/crew-core/src/providers). */
type Ask = { provider: string; label: string; ask: string; name: string; title: string; input: Record<string, unknown>; noAlways?: boolean; group?: string };

const DIFF_BEFORE = "export function shows(prefs: SidebarPrefs, key: string): boolean {\n  return !prefs.hidden.includes(key);\n}";
const DIFF_AFTER = "const hidden = new WeakMap<SidebarPrefs, Set<string>>();\n\nexport function shows(prefs: SidebarPrefs, key: string): boolean {\n  let set = hidden.get(prefs);\n  if (!set) hidden.set(prefs, (set = new Set(prefs.hidden)));\n  return !set.has(key);\n}";

const PROVIDER_ASKS: Ask[] = [
  // Claude: the CLI's own tool names and input; the title is `tool_label` (providers/claude.rs).
  { provider: "claude", label: "Shell", ask: "Clean the build.", name: "Bash", title: "rm -rf dist", input: { command: "rm -rf dist", description: "Remove the build output" } },
  { provider: "claude", label: "Edit", ask: "Build the hidden set once.", name: "Edit", title: "Edit sidebarPrefs.ts", input: { file_path: "/Users/me/crew/src/lib/sidebarPrefs.ts", old_string: DIFF_BEFORE, new_string: DIFF_AFTER } },
  { provider: "claude", label: "Write", ask: "Add a changelog.", name: "Write", title: "Write CHANGELOG.md", input: { file_path: "/Users/me/crew/CHANGELOG.md", content: "# Changelog\n\n## 0.4.0\n\n- Sign-in card in the transcript.\n" } },
  { provider: "claude", label: "MultiEdit", ask: "Rename the flag.", name: "MultiEdit", title: "Edit flags.ts", input: { file_path: "/Users/me/crew/src/lib/flags.ts", edits: [{ old_string: "const beta = true;", new_string: "const preview = true;" }, { old_string: "if (beta)", new_string: "if (preview)" }] } },
  { provider: "claude", label: "Read", ask: "What is in my shell profile?", name: "Read", title: "Read .zshrc", input: { file_path: "/Users/me/.zshrc" } },
  { provider: "claude", label: "Glob", ask: "Find the Rust files.", name: "Glob", title: "Glob **/*.rs", input: { pattern: "**/*.rs", path: "/Users/me/crew" } },
  { provider: "claude", label: "WebFetch", ask: "Read serde's docs.", name: "WebFetch", title: "WebFetch", input: { url: "https://docs.rs/serde/latest/serde/", prompt: "How do I rename a field?" } },
  { provider: "claude", label: "WebSearch", ask: "Look it up.", name: "WebSearch", title: "Search rust async traits", input: { query: "rust async traits" } },
  { provider: "claude", label: "MCP (connector)", ask: "Open the spec in Notion.", name: "mcp__claude_ai_Notion__notion-fetch", title: "Notion · notion fetch", input: { id: "https://notion.so/crew/Spec-1a2b3c" } },
  { provider: "claude", label: "MCP (local server)", ask: "Snapshot the page.", name: "mcp__chrome-devtools__take_snapshot", title: "chrome-devtools · take snapshot", input: { verbose: false } },
  { provider: "claude", label: "Subagent", ask: "Find the parser.", name: "Task", title: "Find the parser", input: { description: "Find the parser", prompt: "Find where the markdown parser turns fences into blocks and report the file and function.", subagent_type: "Explore" } },
  { provider: "claude", label: "Plan", ask: "Plan the migration.", name: "ExitPlanMode", title: "Plan", input: { plan: "1. Add the column with a default.\n2. Backfill in batches of 10k.\n3. Drop the old column after a deploy." } },
  // Codex: `classify_request` (providers/codex.rs).
  { provider: "codex", label: "Command", ask: "Write the marker.", name: "bash", title: "touch /out/cmd.txt", input: { command: "touch /out/cmd.txt", cwd: "/repo", reason: "Write outside the workspace" } },
  { provider: "codex", label: "File change", ask: "Add a note.", name: "edit", title: "Write a.txt", input: { paths: ["/repo/a.txt"] } },
  { provider: "codex", label: "File change, several", ask: "Rename everywhere.", name: "edit", title: "Edit 3 files", input: { paths: ["/repo/src/a.rs", "/repo/src/b.rs", "/repo/README.md"], reason: "Rename the flag" } },
  { provider: "codex", label: "Permissions", ask: "Install the deps.", name: "permissions", title: "More access: needs the network", input: { permissions: { network: true }, reason: "needs the network" } },
  { provider: "codex", label: "MCP", ask: "Echo it.", name: "mcp__plain__echo", title: "plain · echo", input: { text: "one" } },
  // opencode: `ask_of` (providers/opencode.rs); camelCase keys, `shell` for the shell.
  { provider: "opencode", label: "Shell", ask: "Wait a bit.", name: "shell", title: "sleep 30; echo slept", input: { command: "sleep 30; echo slept", timeout: 60000 } },
  { provider: "opencode", label: "Edit", ask: "Fix the typo.", name: "edit", title: "Edit a.rs", input: { filePath: "/repo/src/a.rs", oldString: "fn mian() {", newString: "fn main() {" } },
  { provider: "opencode", label: "Webfetch", ask: "Check the page.", name: "webfetch", title: "Fetch https://example.com", input: { url: "https://example.com", format: "markdown" } },
  { provider: "opencode", label: "Read outside", ask: "Compare with the other repo.", name: "read", title: "Read x.rs", input: { filePath: "/other/x.rs" } },
  { provider: "opencode", label: "Outside the project", ask: "Look in the other repo.", name: "external_directory", title: "/other/dir/*", input: { resources: ["/other/dir/*"] } },
  // Grok: `classify_request` (providers/grok.rs).
  { provider: "grok", label: "Shell", ask: "Say hi.", name: "bash", title: "printf hi", input: { variant: "bash", command: "printf hi" } },
  { provider: "grok", label: "Edit", ask: "Change a.", name: "edit", title: "Edit a.txt", input: { path: "/repo/a.txt" } },
  { provider: "grok", label: "MCP", ask: "Search Notion.", name: "mcp__notion__search", title: "notion · search", input: { query: "roadmap" } },
  { provider: "grok", label: "Unnamed tool", ask: "Fetch it.", name: "tool", title: "web_fetch: https://example.com", input: { url: "https://example.com" } },
];


const LONG_URL =
  "https://api.github.com/search/issues?q=repo%3Aanthropics%2Fclaude-code+is%3Aissue+is%3Aopen+label%3Abug+label%3A%22needs+triage%22+created%3A%3E2026-09-01&sort=reactions-%2B1&order=desc&per_page=100&page=3&utm_source=crew&utm_medium=agent&utm_campaign=triage";
const LONG_COMMAND =
  `curl -sS -X POST "https://api.example.com/v2/organizations/acme/projects/crew/deployments?environment=production&region=us-east-1&dry_run=false&wait=true" -H "Authorization: Bearer $DEPLOY_TOKEN" -H "Content-Type: application/json" --data-binary @deploy.json | jq '.deployments[] | select(.status != "succeeded") | {id, status, started_at}'`;
const HEREDOC = [
  "cat > scripts/migrate.sh <<'EOF'",
  "#!/usr/bin/env bash",
  "set -euo pipefail",
  ...Array.from({ length: 36 }, (_, i) => `psql "$DATABASE_URL" -c "UPDATE accounts SET plan = 'team' WHERE id IN (SELECT id FROM accounts WHERE created_at < now() - interval '${i + 1} days' LIMIT 500);"`),
  "EOF",
  "chmod +x scripts/migrate.sh && ./scripts/migrate.sh",
].join("\n");
const BIG_BEFORE = Array.from({ length: 40 }, (_, i) => `export const setting${i} = readSetting("workspace.${i}", { fallback: ${i}, scope: "global", validate: (value) => typeof value === "number" && value >= 0 });`).join("\n");
const BIG_AFTER = Array.from({ length: 46 }, (_, i) => `export const setting${i} = readSetting("workspace.${i}", { fallback: ${i * 2}, scope: "workspace", validate: isNonNegativeNumber, migrate: (old) => old * 2 });`).join("\n");
const MANY_PATHS = Array.from({ length: 24 }, (_, i) => `/Users/me/Developer/crew/crates/crew-core/src/providers/${["claude", "codex", "opencode", "grok", "runtime", "shared"][i % 6]}/handlers/permission_request_${i}.rs`);
const LONG_PLAN = [
  "# Move sessions to the new store",
  "",
  "## Why",
  "The JSON files under `~/.crew/sessions` are rewritten whole on every turn; with 4k sessions a write takes 120 ms and blocks the UI thread.",
  "",
  "## Steps",
  ...Array.from({ length: 14 }, (_, i) => `${i + 1}. ${["Add the `sessions` table with an index on `workspace_id, updated_at`.", "Write a one-shot importer that reads every JSON file and inserts in batches of 500.", "Run the importer behind a flag; keep writing both stores for a week.", "Compare row counts and checksums nightly; alert on any drift.", "Switch reads to the table; keep the files as a fallback."][i % 5]}`),
  "",
  "## Risks",
  "- A crash mid-import leaves half the sessions in the table: the importer must be idempotent.",
  "- Old clients still write JSON: gate on the protocol version.",
  "",
  "```sql",
  "CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, updated_at INTEGER NOT NULL, body BLOB NOT NULL);",
  "CREATE INDEX sessions_by_workspace ON sessions (workspace_id, updated_at DESC);",
  "```",
].join("\n");

/** What breaks a card: long, many, deep, wide. */
const STRESS_ASKS: Ask[] = [
  { group: "Stress", provider: "claude", label: "One very long command", ask: "Deploy it.", name: "Bash", title: LONG_COMMAND.slice(0, 72), input: { command: LONG_COMMAND } },
  { group: "Stress", provider: "claude", label: "A 40-line heredoc", ask: "Write the migration script.", name: "Bash", title: "cat > scripts/migrate.sh", input: { command: HEREDOC } },
  { group: "Stress", provider: "claude", label: "A big edit with wide lines", ask: "Move the settings to the workspace scope.", name: "Edit", title: "Edit settings.ts", input: { file_path: "/Users/me/Developer/crew/src/lib/settingsEngine/defaults/workspace/settings.ts", old_string: BIG_BEFORE, new_string: BIG_AFTER } },
  { group: "Stress", provider: "claude", label: "A file with a very long name", ask: "Add the fixture.", name: "Write", title: "Write fixture", input: { file_path: "/Users/me/Developer/crew/crates/crew-core/tests/fixtures/codex/codex-revoked-refresh-token-after-sleep-with-pending-approval-and-two-subagents.jsonl", content: "{}\n" } },
  { group: "Stress", provider: "codex", label: "24 files at once", ask: "Rename the handler everywhere.", name: "edit", title: "Edit 24 files", input: { paths: MANY_PATHS } },
  { group: "Stress", provider: "claude", label: "A URL with many query params", ask: "Find the open triage bugs.", name: "WebFetch", title: "WebFetch", input: { url: LONG_URL, prompt: "List the top issues" } },
  { group: "Stress", provider: "claude", label: "A long web search", ask: "Look it up.", name: "WebSearch", title: "Search", input: { query: "how to migrate a tauri 2 app from a json file store to sqlite without blocking the main thread while keeping old clients working" } },
  { group: "Stress", provider: "claude", label: "A long glob", ask: "Find them.", name: "Glob", title: "Glob", input: { pattern: "crates/**/src/{providers,turns}/**/*_{request,response,permission,approval}_handler.rs" } },
  { group: "Stress", provider: "claude", label: "An MCP tool with long names", ask: "Pull the page tree.", name: "mcp__claude_ai_Atlassian_Rovo_Enterprise__getConfluencePageDescendantsWithMetadataAndAttachments", title: "Atlassian Rovo Enterprise · get confluence page descendants", input: { cloudId: "a1b2c3", pageId: "884736", depth: 5, expand: ["body.storage", "version", "ancestors"] } },
  { group: "Stress", provider: "codex", label: "Access with a long reason", ask: "Install and run the e2e suite.", name: "permissions", title: "More access", input: { permissions: { network: true, write: ["/usr/local"] }, reason: "needs the network to download Playwright's browsers and write to /usr/local/share so the e2e suite can launch Chromium headless" } },
  { group: "Stress", provider: "claude", label: "A subagent with a long prompt", ask: "Audit the providers.", name: "Task", title: "Audit approvals", input: { description: "Audit approvals", prompt: Array.from({ length: 8 }, () => "Read every provider driver under crates/crew-core/src/providers and list, for each approval it can raise, the tool name, the title it builds, the input keys, and what the card shows today.").join(" ") } },
  { group: "Stress", provider: "claude", label: "A long Markdown plan", ask: "Plan the store migration.", name: "ExitPlanMode", title: "Plan", input: { plan: LONG_PLAN } },
  { group: "Stress", provider: "opencode", label: "Several directories outside", ask: "Compare the forks.", name: "external_directory", title: "/other", input: { resources: ["/Users/me/Developer/crew-fork-a/*", "/Users/me/Developer/crew-fork-b/src/**", "/tmp/crew-scratch/*", "/Volumes/External/backups/crew/2026-11-08/*"] } },
];

let requests = 100;
function toExample(item: Ask): Example {
  const id = `${item.provider}-${item.label}`.replace(/\W+/g, "-");
  requests += 1;
  return {
    group: item.group ?? PROVIDER_NAMES[item.provider] ?? item.provider,
    title: item.label,
    provider: item.provider,
    ...(item.noAlways ? { noAlways: true } : {}),
    blocks: [
      ask(`${id}-u`, item.ask),
      { id: `${id}-a`, role: "approval", text: item.title, at: at(2), approval: { requestId: requests, name: item.name, input: item.input } },
    ],
  };
}

const PROVIDER_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", opencode: "OpenCode", grok: "Grok" };

/** A browser call waiting on the person, as the daemon's request and the provider's pending row show it. */
const browserAsk = (id: string, title: string, browser: NonNullable<Example["browser"]>, name = "browser_snapshot"): Example => ({
  group: "Browser",
  title,
  browser,
  blocks: [
    ask(`${id}-u`, browser.tab ? "Check the dashboard in my browser." : "Open the billing page in my browser."),
    {
      id: `${id}-t`,
      role: "tool",
      text: name,
      at: at(1),
      tool: { callId: `${id}-call`, name: `mcp__crew__${name}`, title: name, status: "pending" },
    },
  ],
});

/** A send this chat made: the tool call a letter out is. */
const sendTo = (id: string, to: string, text: string, minutesAgo: number): Block => ({
  id,
  role: "tool",
  text: "",
  at: at(minutesAgo),
  tool: { callId: id, name: "send_message", title: "send_message", status: "completed", detail: { kind: "message", to, toId: to, toName: to, text, what: "message", letterId: `L-${id}`, delivery: "started" } },
});
/** A letter this chat got, and the quiet turn it woke (`NO_REPLY`, hidden). */
const letterFrom = (id: string, from: string, text: string, minutesAgo: number): Block[] => [
  { id, role: "user", text, at: at(minutesAgo), fromBot: { id: from, name: ORCH_NAMES[from] ?? from }, letterId: `L-${id}` },
  { id: `${id}-quiet`, role: "assistant", text: "NO_REPLY", at: at(minutesAgo), hidden: true },
];
const ORCH_NAMES: Record<string, string> = { "orch-a": "Test app", "orch-b": "Test app 2", "orch-c": "Test app 3", "orch-d": "Reviewer", "orch-e": "Docs writer" };
const PLAN = "Plan for the release: Test app checks the login, Test app 2 the payments, Test app 3 the emails.";

/** A `delegate` call: this chat started a Crew subagent. */
const delegate = (id: string, to: string, text: string, when: number): Block => ({
  id,
  role: "tool",
  text: "",
  at: when,
  tool: { callId: id, name: "mcp__crew__delegate", title: "delegate", status: "completed", detail: { kind: "message", to, toId: to, toName: AGENT_NAMES[to] ?? to, text, what: "start", letterId: `L-${id}`, delivery: "started" } },
});
const AGENT_NAMES: Record<string, string> = {
  "ag-1": "Scout",
  "ag-2": "Agente A",
  "ag-3": "Agente B",
  "ag-4": "Agente C",
  "ag-5": "Agente D",
  "ag-6": "Refund auditor with a very long name that has to cut",
  "ag-7": "Linter",
  "ag-8": "Notes",
  "ag-9": "Summary",
};
type AgentState = "working" | "done" | "failed";
/** A Crew subagent of `parent`, as the sessions list has it: working, or ended with a report or a failure. */
function child(id: string, parent: string, state: AgentState, model = "claude-haiku-5-5", effort = "low"): Session {
  const ended = state === "working" ? {} : { lastEvent: { kind: state === "done" ? "report" : "failed", at: now, cursor: 1 } };
  return { id, name: AGENT_NAMES[id] ?? id, kind: "terminal", provider: "claude", model, effort, status: state === "working" ? "working" : "idle", parentId: parent, createdAt: now, ...ended } as unknown as Session;
}
const SHELL = { id: "orch-shell", name: "Release check" };
const LEAD = { id: "orch-lead", name: "Planner" };
const AGENT_SESSIONS: Session[] = [
  child("ag-1", SHELL.id, "working"),
  child("ag-2", SHELL.id, "done"),
  child("ag-3", SHELL.id, "working"),
  child("ag-4", SHELL.id, "done", "claude-sonnet-5-5", "medium"),
  child("ag-5", SHELL.id, "failed"),
  child("ag-6", SHELL.id, "working", "claude-opus-5-5", "high"),
  child("ag-7", SHELL.id, "failed"),
  child("ag-8", LEAD.id, "working"),
  child("ag-9", LEAD.id, "done"),
];

/** Agents a chat started: one is one line, two or more a count over a branch each. */
const AGENT_STARTS: Example[] = [
  { group: "Agents", title: "Started while you watch", note: "One agent, a second joins, each ends; then a third.", live: true, blocks: [] },
  {
    group: "Agents",
    title: "One agent, at work",
    refs: true,
    owner: SHELL,
    blocks: [
      { id: "ag1-0", role: "user", text: "Find who calls the refund endpoint.", at: at(6) },
      { id: "ag1-1", role: "assistant", text: "Asking a scout to look.", at: at(6) },
      delegate("ag1-2", "ag-1", "Find every caller of POST /refunds.", at(6)),
    ],
  },
  {
    group: "Agents",
    title: "Two agents",
    refs: true,
    owner: SHELL,
    blocks: [
      { id: "ag2-0", role: "user", text: "Pass a greeting down a chain of two.", at: at(8) },
      { id: "ag2-1", role: "assistant", text: "Starting both.", at: at(8) },
      delegate("ag2-2", "ag-2", "Greet Agente B.", at(8)),
      delegate("ag2-3", "ag-3", "Greet me back.", at(8)),
    ],
  },
  {
    group: "Agents",
    title: "Four agents, and the reply names them",
    note: "Done, at work and failed, a long name; the punctuation after each name sits close to it.",
    refs: true,
    owner: SHELL,
    blocks: [
      { id: "ag4-0", role: "user", text: "Run the chain with everyone.", at: at(9) },
      delegate("ag4-1", "ag-2", "Greet Agente B.", at(9)),
      delegate("ag4-2", "ag-4", "Greet Agente D.", at(9)),
      delegate("ag4-3", "ag-5", "Greet me.", at(9)),
      delegate("ag4-4", "ag-6", "Audit the refunds.", at(9)),
      {
        id: "ag4-5",
        role: "assistant",
        text: "Lancé tres subagentes, [@Agente A](crew:ag-2), [@Agente C](crew:ag-4) y [@Agente D](crew:ag-5), para que pasen un saludo en cadena A → C → D → yo. [@Agente D](crew:ag-5): falló.",
        at: at(8),
      },
    ],
  },
  {
    group: "Agents",
    title: "An agent that failed",
    note: "Hover the line for why.",
    refs: true,
    owner: SHELL,
    blocks: [
      { id: "ag5-0", role: "user", text: "Lint the changed files.", at: at(4) },
      delegate("ag5-1", "ag-7", "Lint what changed.", at(4)),
    ],
  },
  {
    group: "Agents",
    title: "In a bot's chat, one agent",
    note: "No model: a conversation, not a console.",
    bot: true,
    refs: true,
    owner: LEAD,
    blocks: [
      { id: "ag6-0", role: "user", text: "Take notes of the call.", at: at(5) },
      { id: "ag6-1", role: "assistant", text: "Someone will take them.", at: at(5), sent: true },
      delegate("ag6-2", "ag-8", "Take notes of the call.", at(5)),
    ],
  },
  {
    group: "Agents",
    title: "In a bot's chat, two agents",
    bot: true,
    refs: true,
    owner: LEAD,
    blocks: [
      { id: "ag7-0", role: "user", text: "Notes and a summary, please.", at: at(5) },
      { id: "ag7-1", role: "assistant", text: "Two of them are on it.", at: at(5), sent: true },
      delegate("ag7-2", "ag-8", "Take notes of the call.", at(5)),
      delegate("ag7-3", "ag-9", "Summarise the notes.", at(5)),
    ],
  },
];

/** A bot that hands a plan out, hears back from five agents and reports once. */
const ORCHESTRATIONS: Example[] = [
  {
    group: "Letters",
    title: "A bot orchestrating five agents",
    note: "One line when it starts, then only rows for the letters, then the report.",
    bot: true,
    refs: true,
    owner: { id: "orch-lead", name: "Planner" },
    blocks: [
      { id: "or-0", role: "user", text: PLAN, at: at(30) },
      { id: "or-1", role: "assistant", text: "Sending the plan to the three of them and a reviewer.", at: at(30), sent: true },
      sendTo("or-2", "orch-c", "Check the welcome and reset emails.", 29),
      sendTo("or-3", "orch-b", "Run the payment flows on staging.", 29),
      sendTo("or-4", "orch-a", "Check the login with Google and email.", 29),
      { id: "or-5", role: "assistant", text: "NO_REPLY", at: at(29), hidden: true },
      ...letterFrom("or-6", "orch-b", "Payments pass, one refund is slow.", 20),
      ...letterFrom("or-7", "orch-a", "Login works on both.", 18),
      sendTo("or-8", "orch-d", "Look at the slow refund Test app 2 found.", 18),
      { id: "or-9", role: "assistant", text: "NO_REPLY", at: at(18), hidden: true },
      ...letterFrom("or-10", "orch-c", "The reset email has a broken link.", 15),
      sendTo("or-11", "orch-e", "Fix the reset link in the email template.", 15),
      sendTo("or-12", "orch-c", "Docs writer is fixing the link; check it again after.", 15),
      { id: "or-13", role: "assistant", text: "NO_REPLY", at: at(15), hidden: true },
      ...letterFrom("or-14", "orch-d", "The refund waits on a retry; a timeout fixes it.", 9),
      ...letterFrom("or-15", "orch-e", "Link fixed.", 6),
      ...letterFrom("or-16", "orch-c", "Reset email works now.", 4),
      {
        id: "or-17",
        role: "assistant",
        text: "The release is ready: login and emails work, and payments pass. The slow refund needs a longer timeout; [@Reviewer](crew:orch-d) has the change.",
        at: at(3),
      },
    ],
  },
  {
    group: "Letters",
    title: "A session of the user's orchestrating",
    note: "Its turns that letters woke end quiet: their work folds, the letters stay in sight.",
    refs: true,
    owner: { id: "orch-shell", name: "Release check" },
    blocks: [
      { id: "os-0", role: "user", text: PLAN, at: at(30) },
      { id: "os-1", role: "assistant", text: "Reading the release notes first.", at: at(30) },
      { id: "os-2", role: "tool", text: "", at: at(30), tool: { callId: "os-2", name: "Read", title: "Read RELEASE.md", status: "completed" } },
      { id: "os-3", role: "tool", text: "", at: at(30), tool: { callId: "os-3", name: "Bash", title: "git log --oneline -5", status: "completed" } },
      sendTo("os-4", "orch-a", "Check the login with Google and email.", 29),
      sendTo("os-5", "orch-b", "Run the payment flows on staging.", 29),
      sendTo("os-6", "orch-c", "Check the welcome and reset emails.", 29),
      { id: "os-7", role: "assistant", text: "Sent the plan to Test app, Test app 2 and Test app 3; I'll report when all three answer.", at: at(29), usage: { durationMs: 41_000 } },
      ...letterFrom("os-8", "orch-b", "Payments pass, one refund is slow.", 20),
      ...letterFrom("os-9", "orch-a", "Login works on both.", 18),
      { id: "os-10", role: "user", text: "Sure.", at: at(15), fromBot: { id: "orch-c", name: "Test app 3" }, letterId: "L-os-10" },
      { id: "os-11", role: "assistant", text: "Test app 3 found a broken link, asking Docs writer to fix it.", at: at(15) },
      { id: "os-12", role: "tool", text: "", at: at(15), tool: { callId: "os-12", name: "Grep", title: "Grep reset_link", status: "completed" } },
      // The quiet reply's cost, which the daemon moves onto the block before it.
      { ...sendTo("os-13", "orch-e", "Fix the reset link in the email template.", 15), usage: { durationMs: 52_000 } },
      { id: "os-14", role: "assistant", text: "NO_REPLY", at: at(14), hidden: true },
      ...letterFrom("os-15", "orch-e", "Link fixed.", 6),
      { id: "os-16", role: "user", text: "Reset email works now.", at: at(4), fromBot: { id: "orch-c", name: "Test app 3" }, letterId: "L-os-16" },
      { id: "os-17", role: "assistant", text: "The release is ready: login, payments and emails pass. One refund is slow on staging; it is not a blocker.", at: at(3), usage: { durationMs: 9_000 } },
    ],
  },
  {
    group: "Letters",
    title: "One letter out",
    note: "The line opens the letter; the name opens the agent.",
    refs: true,
    owner: { id: "orch-shell", name: "Release check" },
    blocks: [
      { id: "ol-0", role: "user", text: "Tell Reviewer the refund is slow.", at: at(4) },
      sendTo("ol-1", "orch-d", "Look at the slow refund.", 4),
      { id: "ol-2", role: "assistant", text: "Told [@Reviewer](crew:orch-d).", at: at(4) },
    ],
  },
  {
    group: "Letters",
    title: "Two letters out, one back",
    bot: true,
    refs: true,
    owner: { id: "orch-lead", name: "Planner" },
    blocks: [
      { id: "ot-0", role: "user", text: "Ask Test app 2 and 3 for their status.", at: at(10) },
      { id: "ot-1", role: "assistant", text: "Asking both.", at: at(10), sent: true },
      sendTo("ot-2", "orch-c", "Status?", 10),
      sendTo("ot-3", "orch-b", "Status?", 10),
      { id: "ot-4", role: "assistant", text: "NO_REPLY", at: at(10), hidden: true },
      ...letterFrom("ot-5", "orch-b", "Green.", 6),
      { id: "ot-6", role: "assistant", text: "Test app 2 is green; Test app 3 hasn't answered yet.", at: at(5) },
    ],
  },
];

const EXAMPLES: Example[] = [
  browserAsk("ba1", "A tab of theirs", { tab: "browser:a", title: "Dashboard | Acme Analytics", url: "https://app.acme.com/dashboard?range=30d" }),
  browserAsk("ba2", "A page to open", { title: "", url: "https://billing.stripe.com/p/session/test_YWNjdF8xTm9wZ" }, "open_tab"),
  browserAsk("ba3", "A long title", {
    tab: "browser:b",
    title: "Quarterly revenue by region and product line, with forecasts and the board's annotations from the last review",
    url: "https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ/edit#gid=0",
  }),
  ...PROVIDER_ASKS.map(toExample),
  ...STRESS_ASKS.map(toExample),
  {
    group: "Stress",
    title: "A long question, many long options",
    blocks: [
      ask("sq-u", "Set up the sync."),
      {
        id: "sq-c",
        role: "question",
        text: "Sync",
        at: at(2),
        question: {
          requestId: 40,
          questions: [
            {
              question: "Sessions written on two machines at once will conflict when the laptop comes back online after a week offline: which side should win when both changed the same session, and should the losing copy be kept anywhere?",
              header: "Conflicts",
              multiSelect: false,
              options: [
                { label: "Newest write wins, keep the other as a hidden revision you can restore from the session's history", description: "Safe and simple; restoring is a manual step most people will never find." },
                { label: "The machine that started the session wins", description: "Predictable, but a session moved between machines loses its later work." },
                { label: "Merge the transcripts by timestamp", description: "Keeps everything; two agents answering the same message read as one confused turn." },
                { label: "Ask every time", description: "No silent loss; a week offline could mean dozens of prompts at once." },
                { label: "Keep both as separate sessions", description: "Nothing lost, nothing merged; the sidebar doubles." },
                { label: "Lock a session to one machine while it is open", description: "No conflicts at all; needs a server to hold the lock." },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    group: "Questions",
    title: "A bot's first message with choices",
    note: "Click one, or press its letter.",
    bot: true,
    blocks: [
      {
        id: "fm-1",
        role: "assistant",
        text: "Hi, I'm Atlas. What will you mainly use me for?",
        sent: true,
        at: at(2),
        choices: [
          { label: "Sort my inbox and draft replies" },
          { label: "Review this week's spending", description: "From the accounts connected here." },
          { label: "Prepare my meetings the evening before", description: "An agenda, who is coming, what was agreed last time and what is still waiting on you." },
          { label: "Watch the pages of three competitors and tell me what changed", description: "Prices, new features and announcements, once a week, with a link to each page and a short note on why it matters." },
          { label: "Plan trips" },
        ],
      },
    ],
  },
  {
    group: "Questions",
    title: "A choice picked while the bot is busy",
    note: "It waits for the reply in progress; Undo offers the choices again.",
    bot: true,
    blocks: [
      {
        id: "fq-1",
        role: "assistant",
        text: "While I finish checking your calendar: should I also look at next week?",
        sent: true,
        at: at(2),
        choices: [{ label: "Yes, next week too" }, { label: "Only this week", description: "Monday to Sunday." }],
      },
      { id: "queued-fq-2", role: "user", text: "Only this week", at: at(1), streaming: true, letterId: "fq-2" },
    ],
  },
  {
    group: "Settled approvals",
    title: "Approvals decided",
    blocks: [
      ask("a6", "Clean up and push."),
      { id: "a6-a", role: "approval", text: "rm -rf dist", at: at(2), approval: { requestId: 6, name: "Bash", input: { command: "rm -rf dist" }, decided: "allow" } },
      { id: "a6-b", role: "approval", text: "git push --force", at: at(2), approval: { requestId: 7, name: "Bash", input: { command: "git push --force" }, decided: "deny" } },
      { id: "a6-c", role: "approval", text: "npm test", at: at(2), approval: { requestId: 8, name: "Bash", input: { command: "npm test" }, decided: "always" } },
    ],
  },
  {
    group: "Settled approvals",
    title: "Allowed, then ran",
    note: "The approval and the call it let through are one block: the card opens onto what came of it.",
    blocks: [
      ask("ran-u", "Run the tests."),
      {
        id: "ran-t",
        role: "tool",
        text: "npm test",
        at: at(2),
        tool: {
          callId: "ran-c",
          name: "Bash",
          title: "npm test",
          status: "completed",
          detail: { kind: "command", command: "npm test", exitCode: 0, output: " ✓ src/lib/approvals.test.ts (8 tests) 3ms\n ✓ src/lib/transcriptRows.test.ts (55 tests) 41ms\n\n Test Files  2 passed (2)\n      Tests  63 passed (63)" },
        },
        approval: { requestId: 9, name: "Bash", input: { command: "npm test" }, decided: "allow" },
      },
    ],
  },
  {
    group: "Questions",
    title: "One choice",
    blocks: [
      ask("q1", "Set up the database."),
      {
        id: "q1-c",
        role: "question",
        text: "Which database?",
        at: at(2),
        question: {
          requestId: 10,
          questions: [
            {
              question: "Which database should the service use?",
              header: "Database",
              multiSelect: false,
              options: [
                { label: "Postgres (Recommended)", description: "What the other services already run." },
                { label: "SQLite", description: "One file, no server; fine for a single machine." },
                { label: "MySQL", description: "Only if the hosting forces it." },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    group: "Questions",
    title: "Several, one multi-select",
    blocks: [
      ask("q2", "Scaffold the settings page."),
      {
        id: "q2-c",
        role: "question",
        text: "Settings page",
        at: at(2),
        question: {
          requestId: 11,
          questions: [
            {
              question: "Which sections should the page have?",
              header: "Sections",
              multiSelect: true,
              options: [{ label: "General" }, { label: "Notifications" }, { label: "Keybindings" }, { label: "Providers" }],
            },
            {
              question: "Where should it open?",
              header: "Placement",
              multiSelect: false,
              options: [
                { label: "Dialog", description: "Over the window, Escape closes it." },
                { label: "Tab", description: "A tab of its own in the strip." },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    group: "Settled questions",
    title: "Several questions answered",
    blocks: [
      ask("qa-u", "Scaffold the settings page."),
      {
        id: "qa-c",
        role: "question",
        text: "Settings page",
        at: at(2),
        question: {
          requestId: 13,
          questions: [
            { question: "Which sections should the page have?", header: "Sections", multiSelect: true, options: [{ label: "General" }, { label: "Notifications" }, { label: "Keybindings" }, { label: "Providers" }] },
            { question: "Where should it open?", header: "Placement", multiSelect: false, options: [{ label: "Dialog", description: "Over the window, Escape closes it." }, { label: "Tab", description: "A tab of its own in the strip." }] },
          ],
          answers: { "Which sections should the page have?": "General, Keybindings", "Where should it open?": "Tab" },
        },
      },
    ],
  },
  {
    group: "Settled questions",
    title: "Question answered",
    blocks: [
      ask("q3", "Pick a name."),
      {
        id: "q3-c",
        role: "question",
        text: "Name",
        at: at(2),
        question: {
          requestId: 12,
          questions: [{ question: "Which name?", header: "Name", multiSelect: false, options: [{ label: "crew" }, { label: "flock" }] }],
          answers: { "Which name?": "crew" },
        },
      },
    ],
  },
  {
    group: "Sign-in",
    title: "Claude",
    blocks: [
      ask("l1", "Puedes revisar el backup del website de produccion?"),
      { id: "l1-s", role: "system", text: "Failed to authenticate. API Error: 401 OAuth token has expired.", at: at(2), usage: { durationMs: 1000 } },
    ],
  },
  {
    group: "Sign-in",
    title: "Codex",
    provider: "codex",
    blocks: [
      ask("l2", "Run the migrations."),
      { id: "l2-s", role: "system", text: "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.", at: at(2), usage: { durationMs: 1900 } },
    ],
  },
  {
    group: "Sign-in",
    title: "Signed in again",
    note: "After the login: the card goes and the turn goes on.",
    blocks: [
      ask("l3", "Run the migrations."),
      { id: "l3-s", role: "system", text: "Failed to authenticate. API Error: 401 OAuth token has expired.", at: at(2) },
      { id: "l3-n", role: "system", text: RESUMED_NOTE, at: at(1) },
    ],
  },
  {
    group: "Notes and replies",
    title: "Your message with lists and code",
    note: "Lists and inline code as the composer showed them; a # or ** stays as typed. The second waits in the queue.",
    blocks: [
      ask(
        "fm1",
        "Revisa el `useTabs` y después:\n\n- corre `npm test`\n- si falla:\n  1. mira el log en src/lib/tabs.ts\n  2. arregla y vuelve a correr una línea larga que tiene que envolver debajo de su propio texto y no del número\n- [x] el build\n- [ ] el deploy\n\n# esto no es un título, **ni negrita**",
      ),
      { id: "fm1-a", role: "assistant", text: "Listo, todo pasa.", at: at(2) },
      { id: "queued-fm2", role: "user", text: "Y además:\n* el `README`\n* el changelog", at: at(1), streaming: true, letterId: "fm2" },
    ],
  },
  {
    group: "Notes and replies",
    title: "Session notes",
    blocks: [
      ask("n1", "Refactor the sidebar."),
      { id: "n1-s", role: "system", text: "Stopped", at: at(2) },
      { id: "n1-t", role: "system", text: "Context compacted: the conversation was summarized to make room.", at: at(1) },
    ],
  },
  {
    group: "Notes and replies",
    title: "Reply with a diff fence",
    blocks: [
      ask("d1", "Show me the change."),
      { id: "d1-a", role: "assistant", text: "```diff\n- const old = true;\n+ const new = true;\n  function unchanged() {}\n```", at: at(2) },
    ],
  },
  {
    group: "Notes and replies",
    title: "Reply and its footer",
    blocks: [
      ask("r1", "Is the grouping cached?"),
      {
        id: "r1-a",
        role: "assistant",
        text: "Yes: `groupSessions` runs inside a `useMemo` keyed on sessions, prefs and the query.",
        at: at(2),
        usage: { inputTokens: 14200, outputTokens: 310, costUsd: 0.031, durationMs: 9400 },
      },
    ],
  },

  // The notices the cleanup took out or turned into something else, in a transcript around them.
  {
    group: "Cleanup",
    title: "Taken out (saved before notices had a kind)",
    blocks: [
      ask("cx1", "Audit the bundle, set up a standup and make a bot for the notes."),
      { id: "cx1-a", role: "system", text: "Crew restarted mid-turn; the turn carries on.", at: at(2) },
      { id: "cx1-b", role: "system", text: 'Agent "Audit bundle size" finished', at: at(2) },
      { id: "cx1-c", role: "assistant", text: "The audit is in: streamdown and mermaid are 1.3 MB of the chat bundle.", at: at(2) },
      { id: "cx1-d", role: "system", text: "Created bot Scribe (4f2a9c1e)", at: at(2) },
      { id: "cx1-e", role: "system", text: "Description updated by itself", at: at(2) },
      { id: "cx1-f", role: "system", text: "Routine · Standup set up by Conductor", at: at(2) },
      { id: "cx1-g", role: "system", text: "Routine · Standup removed by you", at: at(2) },
      { id: "cx1-h", role: "system", text: "opencode 1.4.2 is newer than 1.3.0, the last one Crew was tested with. Its API is still moving: if something misbehaves, that may be why.", at: at(2) },
      { id: "cx1-i", role: "system", text: "opencode is moving its sessions to 2.x, once (sessions: 12 of 40).", at: at(2) },
      { id: "cx1-j", role: "system", text: "Stopped", at: at(1) },
      { id: "cx1-k", role: "assistant", text: "Scribe is set up and the standup is gone.", at: at(1) },
    ],
  },
  {
    group: "Cleanup",
    title: "Started and stopped by another agent",
    blocks: [
      { id: "cy1-a", role: "system", text: "Created by Conductor", at: at(3) },
      { id: "cy1-b", role: "assistant", text: "Looking at the harness first.", at: at(2) },
      { id: "cy1-c", role: "system", text: "Stopped by Conductor. The session has exited; its transcript stays here.", at: at(1) },
      { id: "cy1-d", role: "system", text: "Stopped by Conductor", kind: "note", at: at(1) },
    ],
  },
  {
    group: "Cleanup",
    title: "Approvals another agent decided",
    blocks: [
      ask("cz1", "Clean the build."),
      { id: "cz1-a", role: "approval", text: "rm -rf dist", at: at(2), approval: { requestId: 31, name: "Bash", input: { command: "rm -rf dist" }, decided: "allow" } },
      { id: "cz1-b", role: "system", text: "Conductor allowed: rm -rf dist", at: at(2) },
      { id: "cz1-c", role: "approval", text: "git push --force", at: at(2), approval: { requestId: 32, name: "Bash", input: { command: "git push --force" }, decided: "deny" } },
      { id: "cz1-d", role: "system", text: "Conductor denied: git push --force", at: at(2) },
      { id: "cz1-e", role: "approval", text: "rm -rf node_modules", at: at(1), approval: { requestId: 33, name: "Bash", input: { command: "rm -rf node_modules" } } },
      { id: "cz1-f", role: "system", text: "Conductor asked the user: rm -rf node_modules. It frees 2 GB before the build.", at: at(1) },
    ],
  },
  {
    group: "Cleanup",
    title: "Compaction",
    blocks: [
      ask("cw1", "Keep going."),
      { id: "cw1-a", role: "system", text: "Compacted the conversation.", at: at(2) },
    ],
  },
  // Every generic notice the transcript draws, one example each, as it is written now: with its kind.
  // A `quiet` line is stored but not drawn; the ones here are shown beside what the person sees.
  {
    group: "Notices",
    title: "Reply and session",
    blocks: [
      { id: "nt0-0", role: "system", text: "Stopped", kind: "quiet", at: at(2) },
      { id: "nt0-1", role: "system", text: "Stopped by Conductor", kind: "note", at: at(2) },
      { id: "nt0-5", role: "system", text: "Signed in and ready for your next message.", kind: "note", at: at(2) },
      { id: "nt0-6", role: "system", text: "Signed in and picking up where it left off.", kind: "note", at: at(2) },
    ],
  },
  {
    group: "Notices",
    title: "A bot's own changes",
    blocks: [
      { id: "nt1-0", role: "system", text: "New session: the cache went cold after 75 minutes idle, with 81k tokens to write again.", kind: "quiet", at: at(2) },
      { id: "nt1-1", role: "system", text: "Started fresh because the conversation got too long.", kind: "note", at: at(2) },
      { id: "nt1-2", role: "system", text: "Rule added: \"Answer in Spanish\"", kind: "note", at: at(2) },
      { id: "nt1-3", role: "system", text: "Rule removed: \"Answer in Spanish\"", kind: "note", at: at(2) },
      { id: "nt1-4", role: "system", text: "Created by Conductor", kind: "note", at: at(2) },
    ],
  },
  {
    group: "Notices",
    title: "Routines and approvals",
    blocks: [
      { id: "nt2-0", role: "system", text: "Routine · Standup", kind: "note", at: at(2) },
      { id: "nt2-1", role: "system", text: "Routine · Standup set up by Conductor", kind: "quiet", at: at(2) },
      { id: "nt2-2", role: "system", text: "Routine · Standup removed by you", kind: "quiet", at: at(2) },
    ],
  },
  {
    group: "Notices",
    title: "Context and commands",
    blocks: [
      { id: "nt3-0", role: "system", text: "Context compacted", kind: "note", at: at(2) },
      { id: "nt3-2", role: "system", text: "Agent \"Audit bundle size\" finished", kind: "quiet", at: at(2) },
      { id: "nt3-5", role: "system", text: "Total cost: $0.12\nTotal duration (API): 41s", kind: "note", at: at(2) },
      { id: "nt3-6", role: "system", text: "Fast mode is not available: this model does not offer it.", kind: "note", at: at(2) },
      { id: "nt3-7", role: "system", text: "Auto mode is not available here, so Claude will ask before every action.", kind: "note", at: at(2) },
    ],
  },
  {
    group: "Notices",
    title: "Provider specifics",
    blocks: [
      { id: "nt4-0", role: "system", text: "No goal is set.", kind: "note", at: at(2) },
      { id: "nt4-1", role: "system", text: "MCP servers\n- notion\n- chrome-devtools", kind: "note", at: at(2) },
      { id: "nt4-2", role: "system", text: "Undid the last 2 replies", kind: "note", at: at(2) },
      { id: "nt4-3", role: "system", text: "Grok could not load the earlier conversation, so it started a new one.", kind: "note", at: at(2) },
      { id: "nt4-5", role: "system", text: "Grok stopped because this reply needed too many steps.", kind: "note", at: at(2) },
      { id: "nt4-6", role: "system", text: "opencode is updating its saved conversations, so this reply may take longer.", kind: "note", at: at(2) },
      { id: "nt4-7", role: "system", text: "Codex lost the connection and is trying again.", kind: "note", at: at(2) },
    ],
  },
  {
    group: "Notices",
    title: "Errors",
    blocks: [
      { id: "nt5-0", role: "system", text: "Interrupted", kind: "quiet", at: at(2) },
      { id: "nt5-1", role: "system", text: "Claude could not finish this reply.", kind: "error", at: at(2) },
      { id: "nt5-2", role: "system", text: "Grok is rate limited.", kind: "error", at: at(2) },
      { id: "nt5-3", role: "system", text: "opencode could not update its saved conversations: disk is full", kind: "error", at: at(2) },
    ],
  },
  {
    group: "References",
    title: "Every reference in a bot's bubbles",
    note: "Hover a web link for its card.",
    bot: true,
    refs: true,
    blocks: [
      {
        id: "rf-0",
        role: "user",
        text: "Ask [@Scribe](crew:ref-bot) and [@Fix the login bug](crew:ref-session) to check @src/surfaces/chat/Markdown.tsx and @docs/reports/2026/december/week-49/weekly-spending-summary-final.md before we ship from [@login-fix](<crew:/tmp/crew-gallery/login-fix>).",
        at: at(4),
      },
      {
        id: "rf-1",
        role: "assistant",
        text: [
          "I read the [Claude Code repository](https://github.com/anthropics/claude-code) and the [example page](https://example.com), and the [missing page](https://example.com/nothing-here) did not answer. [@Scribe](crew:ref-bot) will take the notes, [@Fix the login bug](crew:ref-session) has the fix on [@login-fix](<crew:/tmp/crew-gallery/login-fix>), and a [@helper](crew:ref-subagent) checked the build.",
          "---",
          "That one está[@Finanzas](crew:ref-bot2), and [@Scribe](crew:ref-bot)'s notes are done.",
          "---",
          "Run `npm run build` once, then open `/etc/hosts` and `/System/Library/CoreServices/SystemVersion.plist`. The report is at `~/Library/Application Support/Crew/reports/2026/december/week-49/weekly-spending-summary-final.md`, and the settings live in [hosts](/etc/hosts).",
        ].join("\n\n"),
        at: at(3),
      },
    ],
  },
  {
    group: "References",
    title: "A session's reply, a bot's letter and a note naming agents",
    note: "Out of a bubble the mention is the same.",
    refs: true,
    blocks: [
      { id: "rs-0", role: "user", text: "Ask Scribe for the notes.", at: at(5), fromBot: { id: "ref-bot", name: "Scribe" } },
      { id: "rs-1", role: "system", text: "Created by Conductor", at: at(4) },
      {
        id: "rs-2",
        role: "assistant",
        text: "I asked[@Scribe](crew:ref-bot) and [@Finanzas](crew:ref-bot2) for their notes, [@Fix the login bug](crew:ref-session) has the fix on [@login-fix](<crew:/tmp/crew-gallery/login-fix>), and a [@helper](crew:ref-subagent) checked the build. See https://example.com and [the repo](https://github.com/anthropics/claude-code).",
        at: at(3),
      },
    ],
  },
  {
    group: "References",
    title: "Tabs of the user's browser, named both ways",
    note: "A click brings the tab to the front, or opens it again once closed; one with nothing left to open keeps its name, quieter.",
    refs: true,
    blocks: [
      {
        id: "rt-0",
        role: "user",
        text: "Revisa el checkout en [@Checkout | Shop](crew:browser:ref-shop) y compáralo con [@Stripe Docs](crew:browser:ref-stripe).",
        at: at(4),
      },
      {
        id: "rt-1",
        role: "assistant",
        text: "Dejé listo el browser en [@Checkout | Shop](crew:browser:ref-shop), con el cupón aplicado. Cerraste [@Precios](crew:browser:ref-reopen), pero sigue a un clic; [@Borrador](crew:browser:ref-closed) ya no se puede abrir.",
        at: at(3),
      },
    ],
  },
  ...AGENT_STARTS,
  ...ORCHESTRATIONS,
];

/** The bots and sessions the References examples name. */
const REF_AGENTS = [
  { id: "ref-bot", name: "Scribe", kind: "bot", provider: "claude" },
  { id: "ref-bot2", name: "Finanzas", kind: "bot", provider: "claude" },
  { id: "ref-session", name: "Fix the login bug", kind: "session", provider: "codex" },
  { id: "ref-subagent", name: "helper", kind: "subagent", provider: "claude" },
  ...Object.entries(ORCH_NAMES).map(([id, name]) => ({ id, name, kind: "bot", provider: "claude", workspaceId: "gallery" })),
  { id: "orch-lead", name: "Planner", kind: "bot", provider: "claude", workspaceId: "gallery" },
  { id: "orch-shell", name: "Release check", kind: "terminal", provider: "claude", workspaceId: "gallery" },
  ...AGENT_SESSIONS,
] as unknown as Session[];
const REF_TREES = [{ name: "login-fix", path: "/tmp/crew-gallery/login-fix" }];
/** A tab the References examples name that was closed this run, so it opens again. */
const REF_CLOSED_TABS = [{ id: "browser:ref-reopen", name: "Precios", url: "https://stripe.com/pricing" }];
/** The browser tabs the References examples name; `browser:ref-closed` is in neither list. */
const REF_TABS = [
  { id: "browser:ref-shop", name: "Checkout | Shop", url: "https://shopify.com/checkout" },
  { id: "browser:ref-stripe", name: "Stripe Docs", url: "https://stripe.com/docs" },
];

/**
 * Every open card in an example as the user might have settled it: approvals
 * allowed, every third denied and every fifth always allowed; questions
 * answered with their first choices, every third skipped; a bot's offer answered with its longest choice.
 */
let settles = 0;
function settledAll(blocks: Block[]): Block[] {
  const answered = new Set(choicePicks(blocks).keys());
  return blocks.flatMap((block): Block[] => {
    if (block.choices?.length && !answered.has(block.id)) {
      // The longest, to show how one that wraps settles.
      const size = (one: (typeof block.choices)[number]) => one.label.length + (one.description?.length ?? 0);
      const choice = block.choices.reduce((long, one) => (size(one) > size(long) ? one : long));
      return [block, { id: `${block.id}-picked`, role: "user", text: choice.label, at: (block.at ?? now) + 1 }];
    }
    if (block.approval && !block.approval.decided) {
      settles += 1;
      const decided: ApprovalDecision = settles % 3 === 0 ? "deny" : settles % 5 === 0 ? "always" : "allow";
      return [{ ...block, approval: { ...block.approval, decided } }];
    }
    if (block.question && !block.question.answers && !block.question.dismissed) {
      settles += 1;
      if (settles % 3 === 0) return [{ ...block, question: { ...block.question, dismissed: true } }];
      const answers = Object.fromEntries(
        block.question.questions.map((q) => [q.question, (q.multiSelect ? q.options.slice(0, 2) : q.options.slice(0, 1)).map((o) => o.label).join(", ")]),
      );
      return [{ ...block, question: { ...block.question, answers } }];
    }
    return [block];
  });
}

/** The gallery's own machine in the request store: the examples' requests, as a daemon would list them. */
const GALLERY_ENV = "gallery";

function useGalleryAccess(examples: readonly Example[]) {
  useEffect(() => {
    const requests = [
      ...examples.flatMap((example, i) =>
        example.browser
          ? [{ id: `gallery-${i}`, sessionId: `gallery-${example.title}`, sessionName: "Gallery", workspaceId: "gallery", createdAt: now, ...example.browser }]
          : [],
      ),
    ];
    access.set({ seq: Date.now(), requests, grants: [] }, GALLERY_ENV);
    return () => access.forget(GALLERY_ENV);
  }, [examples]);
}

function Widget({ example, settled }: { example: Example; settled: boolean }) {
  const initial = useMemo(() => (settled ? settledAll(example.blocks) : example.blocks), [example.blocks, settled]);
  const [blocks, setBlocks] = useState(initial);
  const [shown, setShown] = useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setBlocks(initial);
  }
  // Each example is its own short transcript: its day break would only repeat "Today".
  const picks = useMemo(() => choicePicks(blocks), [blocks]);
  // A pick is drawn by its offer, as the transcript does: not as a message, nor in the queue.
  const rows = useMemo(() => {
    const said = new Set([...picks.values()].map((pick) => pick.answer.id));
    const rows = groupRows(blocks.filter((block) => !said.has(block.id))).filter((row) => row.kind !== "date");
    // A chat with an owner is drawn as the real one is: a bot's as a DM, a session's in folds; what a quiet turn
    // wrote on the way out of sight.
    if (!example.owner) return rows;
    return example.bot ? dmTurns(rows, false, () => false, quietNarration(blocks)) : foldTurns(rows, false, quietNarration(blocks));
  }, [blocks, picks, example.owner, example.bot]);
  const letters = useMemo<LetterScope>(
    () => ({ owner: example.owner ?? null, sessions: example.agents ?? REF_AGENTS, openThread: () => undefined }),
    [example.owner, example.agents],
  );
  const queue = useMemo<QueueScope>(
    () => ({
      items: blocks.flatMap((b) => (b.streaming && b.role === "user" && b.letterId ? [{ id: b.letterId, text: b.text, files: [], steering: false }] : [])),
      onDispose: (id) => setBlocks((all) => all.filter((b) => b.letterId !== id)),
    }),
    [blocks],
  );
  const onApprove = (requestId: number, decision: ApprovalDecision) =>
    setBlocks((all) => all.map((b) => (b.approval?.requestId === requestId ? { ...b, approval: { ...b.approval, decided: decision } } : b)));
  const onAnswer = (requestId: number, answers: Answers | null) =>
    setBlocks((all) =>
      all.map((b) =>
        b.question?.requestId === requestId ? { ...b, question: { ...b.question, ...(answers ? { answers } : { dismissed: true }) } } : b,
      ),
    );
  const choices = useMemo<ChoiceScope>(() => {
    const open = openChoices(blocks);
    return {
      open: new Set(open),
      hot: open[0] ?? null,
      pick: (label) => {
        setBlocks((all) => [...all, { id: `picked-${all.length}`, role: "user", text: label, at: Date.now() }]);
        return Promise.resolve(true);
      },
      picks,
    };
  }, [blocks, picks]);
  const touched = blocks !== initial;
  const actions = use(ChatContext);
  const refActions = useMemo(
    () => ({
      ...actions,
      agents: example.agents ?? REF_AGENTS,
      worktrees: REF_TREES,
      browserTabs: REF_TABS,
      closedTabs: REF_CLOSED_TABS,
      tabs: REF_TABS,
      openTab: () => undefined,
      resolvePath: (path: string) => (path.startsWith("/") ? path : null),
    }),
    [actions, example.agents],
  );
  return (
    <section className="flex flex-col gap-3 border-t border-hairline pt-6">
      <header className="flex items-baseline gap-3">
        <h3 className="text-[13px] font-medium">{example.title}</h3>
        {example.note && <p className="text-[12px] text-text-muted">{example.note}</p>}
        <span className="flex-1" />
        {touched && (
          <button type="button" onClick={() => setBlocks(initial)} className="text-[12px] text-text-muted hover:text-text">
            Reset
          </button>
        )}
      </header>
      <ChatContext value={example.refs ? refActions : actions}>
      <ChatSessionContext value={{ id: `gallery-${example.title}`, provider: example.provider ?? "claude", ...(example.bot ? { bot: true } : {}), ...(example.owner ? { quiet: true } : {}) }}>
        <ChoiceContext value={choices}>
        <QueueContext value={queue}>
        <AlwaysAllow value={!example.noAlways}>
        <LetterContext value={letters}>
          <div>
            <Rows rows={rows} working={example.working ?? (example.browser !== undefined && !settled)} focusId={null} onApprove={onApprove} onAnswer={onAnswer} />
          </div>
        </LetterContext>
        </AlwaysAllow>
        </QueueContext>
        </ChoiceContext>
      </ChatSessionContext>
      </ChatContext>
    </section>
  );
}

/**
 * A chat starting agents as you watch: one, a second that turns the line into a group, each ending, then a
 * third. What the motion is for is judged here, at its own pace, and again with reduced motion.
 */
const LIVE_STEPS: { after: number; starts?: string; ends?: [string, AgentState] }[] = [
  { after: 0, starts: "ag-2" },
  { after: 1400, starts: "ag-3" },
  { after: 2800, ends: ["ag-2", "done"] },
  { after: 3800, ends: ["ag-3", "failed"] },
  { after: 5000, starts: "ag-4" },
  { after: 6400, ends: ["ag-4", "done"] },
];
function LiveStarts({ example }: { example: Example }) {
  const [run, setRun] = useState(0);
  const [step, setStep] = useState(0);
  const [base, setBase] = useState(now);
  useEffect(() => {
    const timers = LIVE_STEPS.map((one, index) => window.setTimeout(() => setStep(index + 1), one.after));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [run]);
  const played = useMemo(() => {
    const done = LIVE_STEPS.slice(0, step);
    const state = new Map<string, AgentState>();
    const blocks: Block[] = [{ id: `lv${run}-0`, role: "user", text: "Pass a greeting down the chain.", at: base }];
    for (const [index, one] of done.entries()) {
      if (one.starts) {
        state.set(one.starts, "working");
        blocks.push(delegate(`lv${run}-${index + 1}`, one.starts, "Greet the next one.", base + one.after));
      }
      if (one.ends) state.set(one.ends[0], one.ends[1]);
    }
    const agents = [
      ...REF_AGENTS.filter((agent) => !state.has(agent.id)),
      ...[...state].map(([id, st]) => child(id, SHELL.id, st)),
    ];
    return { ...example, owner: SHELL, refs: true, working: step < LIVE_STEPS.length, agents, blocks };
  }, [example, step, run, base]);
  const replay = () => {
    setStep(0);
    setBase(Date.now());
    setRun((n) => n + 1);
  };
  return (
    <div className="flex flex-col gap-2">
      <Widget key={run} example={played} settled={false} />
      <button type="button" onClick={replay} className="self-start rounded-full bg-card px-3 py-1 text-[12.5px] text-text-muted hover:bg-selected hover:text-text">
        Play again
      </button>
    </div>
  );
}

const GROUPS = [...new Set(EXAMPLES.map((example) => example.group))];
const slug = (group: string) => group.toLowerCase().replace(/\W+/g, "-");

type State = "open" | "settled";

/** Every card waiting on you, or every one already settled: `?widgets&state=settled`, kept in the URL across reloads. */
function useGalleryState(): [State, (next: State) => void] {
  const [state, setState] = useState<State>(() => (new URLSearchParams(window.location.search).get("state") === "settled" ? "settled" : "open"));
  const choose = (next: State) => {
    const url = new URL(window.location.href);
    url.searchParams.set("state", next);
    window.history.replaceState(window.history.state, "", url);
    setState(next);
  };
  return [state, choose];
}

const COMPOSER_DRAFT =
  "Ask @Scribe and @Finanzas, then @Fix the login bug on @login-fix.\n@helper should read https://github.com/anthropics/claude-code and https://example.com/a/very/long/path/that/keeps/going/until/it/has/to/wrap/onto/the/next/line?with=query&and=more before https://example.com/nothing-here.";
const NO_FILES = new Set<string>();

/** The composer's field with mentions and links in it, as the chat's composer draws them; nothing is sent. */
function ComposerExample() {
  const [draft, setDraft] = useState(COMPOSER_DRAFT);
  const icons = useAgentIcons(REF_AGENTS);
  const agents = useMemo(
    () => [
      ...REF_AGENTS.map((agent) => ({ name: agent.name, icon: icons.get(agent.id), kind: mentionKind(agent.kind) })),
      ...REF_TREES.map((tree) => ({ name: tree.name, kind: "worktree" })),
    ],
    [icons],
  );
  return (
    <section data-composer-example className="flex flex-col gap-3 border-t border-hairline pt-6">
      <header className="flex items-baseline gap-3">
        <h3 className="text-[13px] font-medium">The composer, with mentions and links</h3>
        <p className="text-[12px] text-text-muted">Edit inside a link; ⌘-click opens it.</p>
      </header>
      <div className="ds-composer rounded-[20px] border border-border bg-surface px-4 py-3">
        <PromptEditor
          value={draft}
          placeholder="Ask anything"
          label="Message"
          known={NO_FILES}
          agents={agents}
          entries={[]}
          onChange={(value) => setDraft(value)}
          onCaret={() => {}}
          onKeyDown={() => {}}
          onPasteFiles={() => {}}
        />
      </div>
    </section>
  );
}

export default function Gallery() {
  // A diff mounted before the shared highlighter exists stays blank until it mounts again; on a page of nothing but cards, every one would.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void preloadHighlighter({ themes: [THEME.light, THEME.dark], langs: ["typescript", "markdown"] }).finally(() => setReady(true));
  }, []);
  const [state, setState] = useGalleryState();
  useGalleryAccess(EXAMPLES);
  return (
    <div data-widgets className="h-screen overflow-y-auto bg-canvas text-text">
      <div className="crew-prose mx-auto flex w-full max-w-chat flex-col gap-10 px-6 pt-10 pb-24">
        <header>
          <h1 className="text-[18px] font-semibold">Transcript widgets</h1>
          <p className="text-[13px] text-text-muted">Every card and note the transcript draws, with made-up blocks. Answer or decide one to see what it becomes.</p>
        </header>
        <div className="flex items-center gap-1 self-start rounded-full bg-card p-0.5 text-[12.5px]">
          {(["open", "settled"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setState(key)}
              className={`rounded-full px-3 py-1 ${state === key ? "bg-canvas text-text shadow-sm" : "text-text-muted hover:text-text"}`}
            >
              {key === "open" ? "Waiting on you" : "All settled"}
            </button>
          ))}
        </div>
        <nav className="flex flex-wrap gap-1.5">
          {GROUPS.map((group) => (
            <a key={group} href={`#${slug(group)}`} className="rounded-full bg-card px-3 py-1 text-[12.5px] text-text-muted hover:bg-selected hover:text-text">
              {group}
            </a>
          ))}
        </nav>
        {ready &&
          EXAMPLES.map((example, index) => (
            <div key={`${example.group}-${example.title}`} className="flex flex-col gap-10">
              {EXAMPLES[index - 1]?.group !== example.group ? (
                <h2 id={slug(example.group)} className="scroll-mt-6 pt-6 text-[16px] font-semibold">
                  {example.group}
                </h2>
              ) : null}
              {example.live ? <LiveStarts example={example} /> : <Widget example={example} settled={state === "settled"} />}
            </div>
          ))}
        {ready ? <ComposerExample /> : null}
      </div>
    </div>
  );
}
