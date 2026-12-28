import type { Block, ToolDetail } from "../../../lib/protocol";
import type { Session } from "../../../lib/types";
import { useTeamLook, type Sample } from "./teamLook";

export type TeamShown = "real" | "three" | "eight" | "working";

const step = (detail: ToolDetail, name = "Tool") => ({ role: "tool", text: name, tool: { callId: name, name, title: name, status: "pending", detail } }) as Block;
const read = (path: string) => step({ kind: "file", path } as ToolDetail, "Read");
const edit = (path: string) => step({ kind: "edit", path } as ToolDetail, "Edit");
const run = (command: string, description?: string) => step({ kind: "command", command, description } as ToolDetail, "Bash");
const THINKS = { role: "reasoning", text: "" } as Block;

const STEPS: readonly Block[] = [
  read("src/composer/Writer.tsx"),
  edit("src/composer/Writer.tsx"),
  run("npm test"),
  THINKS,
  run("rg -l useWriter src", "Finding every place that opens the writer and what each one passes to it"),
  read("src/state/transcripts.ts"),
  run("npm run build"),
  edit("e2e/composer.test.ts"),
  run("git commit"),
];

/** `tokens`: in thousands. One without them is as from an older machine, which does not say. */
type Mate = { name: string; provider: string; model?: string; tokens?: number; at?: "asks" | "stopped"; step?: Block | undefined };

const TEAMS: Record<Exclude<TeamShown, "real">, readonly Mate[]> = {
  three: [
    { name: "Release notes", provider: "opencode", model: "opencode/big-pickle", tokens: 46, at: "asks" },
    { name: "Linux port", provider: "grok", model: "grok-4.5", tokens: 212, at: "stopped" },
    { name: "Flake hunter", provider: "codex", model: "gpt-6-luna", tokens: 128, step: run("npm test") },
  ],
  eight: [
    { name: "Payments", provider: "claude", model: "claude-opus-5-5", tokens: 1_340, at: "asks" },
    { name: "Check that the statement importer still reads every bank we support", provider: "codex", model: "gpt-6-astra", tokens: 684, at: "stopped" },
    { name: "UI", provider: "grok", model: "grok-4.5", tokens: 9, step: edit("src/budgets/Bars.tsx") },
    { name: "Move the monthly summary to the new ledger without changing its totals", provider: "claude", model: "claude-fable-5-2", tokens: 2_710, step: run("node scripts/compare.mjs", "Comparing the totals of the last twelve months against the old summary") },
    { name: "Docs", provider: "opencode", model: "opencode/big-pickle", step: read("docs/ledger/double-entry-and-rounding.md") },
    { name: "Rounding bug", provider: "codex", model: "gpt-6-luna", tokens: 118, step: run("npm test") },
    { name: "A much longer name than anyone would ever give to a subagent on purpose", provider: "claude", model: "claude-sonnet-5-5", tokens: 871, step: THINKS },
    { name: "Seeds", provider: "grok", tokens: 71, step: run("npm run build") },
  ],
  working: [
    { name: "Writer", provider: "claude", model: "claude-opus-5-5", tokens: 164 },
    { name: "Flake hunter", provider: "codex", model: "gpt-6-luna", tokens: 398 },
    { name: "Find every place that still opens the old composer", provider: "claude", model: "claude-haiku-5-5", tokens: 21 },
    { name: "Linux port", provider: "grok", model: "grok-4.5", tokens: 207 },
    { name: "Docs", provider: "opencode", model: "opencode/big-pickle", tokens: 58 },
  ],
};
/** Those that come as others end. */
const LATER = ["Keyboard", "Phone layout", "Release notes", "Dark colours"];

const rowOf = (chat: string, id: string, mate: Mate, createdAt: number) =>
  ({
    id,
    kind: "child",
    parentId: chat,
    name: mate.name,
    provider: mate.provider,
    model: mate.model ?? "",
    ...(mate.tokens && { tokens: mate.tokens * 1000 }),
    status: mate.at === "asks" ? "needs-input" : mate.at === "stopped" ? "error" : "working",
    createdAt,
    turn: mate.at ? null : { startedAt: Date.now(), step: mate.step },
  }) as Session;

const change = (id: string, to: (row: Session) => Session) =>
  useTeamLook.setState(({ sample }) => (sample?.rows[id] ? { sample: { ...sample, rows: { ...sample.rows, [id]: to(sample.rows[id]) } } } : {}));

let stops = () => {};

/** Shows a chat with another team, or with its own again. */
export function showTeam(chat: string, of: TeamShown) {
  stops();
  if (of === "real") return useTeamLook.setState({ sample: null });
  const mates = TEAMS[of].map((mate, at) => [`${of}-${at}`, of === "working" ? { ...mate, step: STEPS[at * 2] } : mate] as const);
  const sample: Sample = { chat, of, rows: Object.fromEntries(mates.map(([id, mate], at) => [id, rowOf(chat, id, mate, at)])) };
  useTeamLook.setState({ sample });
  if (of === "working") stops = work(chat);
}

/** They go from step to step, one at a time. Now and then one ends, and a little later another comes. */
function work(chat: string): () => void {
  let beat = 0;
  let came = 0;
  const timer = setInterval(() => {
    beat++;
    const working = Object.values(useTeamLook.getState().sample?.rows ?? {}).filter(({ status }) => status === "working");
    if (beat % 14 === 8) return change(working[1]!.id, (row) => ({ ...row, status: "idle", turn: null }));
    if (beat % 14 === 12) {
      const id = `working-late-${came}`;
      const row = rowOf(chat, id, { name: LATER[came % LATER.length]!, provider: ["codex", "claude", "opencode"][came % 3]!, step: STEPS[0] }, 100 + came++);
      return useTeamLook.setState(({ sample }) => ({ sample: sample && { ...sample, rows: { ...sample.rows, [id]: row } } }));
    }
    const row = working[(beat * 2) % working.length]!;
    const next = STEPS[(STEPS.indexOf(row.turn!.step as Block) + 1) % STEPS.length]!;
    change(row.id, (row) => ({ ...row, tokens: (row.tokens ?? 0) + 3000 + beat * 100, turn: { ...row.turn!, step: next as never } }));
  }, 1100);
  return () => clearInterval(timer);
}
