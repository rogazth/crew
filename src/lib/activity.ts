import { plainMentions } from "./crewRefs";
import { isOpen, type Block } from "./blocks";
import { detailOf, prettyTitle, toolLine } from "./toolDetail";

/** What a run of tool calls was for. Drives the phase icon and its one-line label. */
export type PhaseKind = "edit" | "research" | "run" | "other";

export type Phase = { id: string; kind: PhaseKind; blocks: Block[] };

/** A phase folds tool calls; thinking and questions stand on their own. */
export type ActivityItem =
  | { kind: "phase"; phase: Phase }
  | { kind: "reasoning"; block: Block }
  | { kind: "question"; block: Block };

const EDIT = /^(edit|multiedit|write|notebookedit)$/i;
const RUN = /^(bash|shell|command|terminal)$/i;
const RESEARCH = /^(read|notebookread|glob|grep|ls|websearch|webfetch|search|find|list)$/i;

export function kindOf(name: string): PhaseKind {
  if (EDIT.test(name)) return "edit";
  if (RUN.test(name)) return "run";
  if (RESEARCH.test(name) || /search|fetch|read/i.test(name)) return "research";
  return "other";
}

/**
 * What the call was. The detail knows — Claude's `Bash`, Codex's `exec_command`
 * and opencode's `bash` all arrive as a command — so the name regexes above are
 * only the fallback for a provider that sent no detail.
 */
export function phaseKind(block: Block): PhaseKind {
  const detail = detailOf(block);
  switch (detail?.kind) {
    case "command":
      return "run";
    case "edit":
      return "edit";
    case "file":
    case "search":
    case "fetch":
      return "research";
    case "message":
    case "crew":
    case "todo":
    case "agent":
    case "mcp":
    case "plan":
    case "output":
      return "other";
    default:
      return kindOf(toolName(block));
  }
}

function toolName(block: Block): string {
  return block.tool?.name ?? block.approval?.name ?? "";
}

export function buildActivity(blocks: Block[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  let phase: Phase | null = null;
  for (const block of blocks) {
    if (block.role === "reasoning") {
      phase = null;
      items.push({ kind: "reasoning", block });
      continue;
    }
    if (block.role === "question") {
      phase = null;
      items.push({ kind: "question", block });
      continue;
    }
    // A subagent is a run of its own, nested: nothing folds in with it.
    if (detailOf(block)?.kind === "agent") {
      phase = null;
      items.push({ kind: "phase", phase: { id: block.id, kind: "other", blocks: [block] } });
      continue;
    }
    const kind = phaseKind(block);
    if (phase && phase.kind === kind) {
      phase.blocks.push(block);
      continue;
    }
    phase = { id: block.id, kind, blocks: [block] };
    items.push({ kind: "phase", phase });
  }
  return items;
}

export function phaseOpen(phase: Phase): boolean {
  return phase.blocks.some(isOpen);
}

/** A folded phase must still say that something in it went wrong. */
export function phaseFailed(phase: Phase): boolean {
  return phase.blocks.some((block) => block.tool?.status === "failed");
}

/** "Read sidebarPrefs.ts" → the file; "npm run lint" → nothing. */
function targetOf(block: Block): string | null {
  const detail = detailOf(block);
  if (detail?.kind === "file" || detail?.kind === "edit") return detail.path;
  if (detail) return null;
  const title = block.tool?.title ?? block.text;
  const match = /^(?:Read|Edit|Write|Glob|Grep|Search|Fetch|List)\s+(.+)$/.exec(title);
  return match?.[1] ?? null;
}

/** A phase counts a call as a search when the detail says so, name be damned. */
function isSearch(block: Block): boolean {
  const detail = detailOf(block);
  if (detail) return detail.kind === "search" || detail.kind === "fetch";
  return /^(glob|grep|websearch|search|find)$/i.test(toolName(block));
}

/** One file by its name — the rows under the label carry the path — or a count. */
function fileLabel(files: Set<string>): string {
  if (files.size === 1) return [...files][0]!.split("/").pop()!;
  return `${files.size} files`;
}

/**
 * One line for the folded phase. Present tense while any call is still open,
 * past once they all settled: "Reading 3 files" becomes "Read 3 files".
 */
export function phaseLabel(phase: Phase): string {
  const live = phaseOpen(phase);
  const files = new Set<string>();
  let searches = 0;
  for (const block of phase.blocks) {
    const target = targetOf(block);
    if (isSearch(block)) searches += 1;
    else if (target) files.add(target);
  }
  const count = phase.blocks.length;
  switch (phase.kind) {
    case "edit":
      return files.size > 0 ? `${live ? "Editing" : "Edited"} ${fileLabel(files)}` : live ? "Editing" : "Edited";
    case "research":
      if (files.size > 0 && searches === 0) return `${live ? "Reading" : "Read"} ${fileLabel(files)}`;
      if (files.size === 0) return live ? "Searching the project" : "Searched the project";
      return live ? "Exploring the project" : "Explored the project";
    case "run":
      if (count === 1) return live ? "Running a command" : "Ran a command";
      return `${live ? "Running" : "Ran"} ${count} commands`;
    default:
      if (count === 1) return prettyTitle(phase.blocks[0]!.tool?.title ?? phase.blocks[0]!.text, phase.blocks[0]!.tool?.name);
      return `${live ? "Using" : "Used"} ${count} tools`;
  }
}

/** What a folded run says it was: its line, and the glyph that line wears. */
export type ActivityDigest = { label: string; kind: PhaseKind | "thought" };

/**
 * One line for a whole run of activity. Phases of the same kind are counted
 * together however often thinking split them up, and every kind is on the
 * line, the biggest first: "Ran 8 commands, read 2 files, used 3 tools". A
 * kind left off would be work the line says was never done.
 */
export function activityDigest(items: ActivityItem[]): ActivityDigest {
  const byKind = new Map<PhaseKind, Block[]>();
  let thoughts = 0;
  for (const item of items) {
    if (item.kind === "reasoning") {
      thoughts += 1;
      continue;
    }
    if (item.kind === "question") continue;
    const held = byKind.get(item.phase.kind);
    if (held) held.push(...item.phase.blocks);
    else byKind.set(item.phase.kind, [...item.phase.blocks]);
  }
  if (byKind.size === 0) {
    if (thinking(items.at(-1))) return { kind: "thought", label: "Thinking" };
    return { kind: "thought", label: thoughts === 1 ? "Thought" : `Thought ${thoughts} times` };
  }
  // Ties keep the order the kinds first appeared in: sort is stable, and a Map
  // iterates in insertion order.
  const ranked = [...byKind]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([kind, blocks]) => ({ kind, label: phaseLabel({ id: blocks[0]!.id, kind, blocks }) }));
  const [first, ...rest] = ranked;
  return {
    kind: first!.kind,
    label: [first!.label, ...rest.map((part) => decap(part.label))].join(", "),
  };
}

function thinking(item: ActivityItem | undefined): boolean {
  return item?.kind === "reasoning" && item.block.streaming === true;
}

/** take → Taking, navigate → Navigating, run → Running. */
function ing(word: string): string {
  const w = word.toLowerCase();
  if (!w) return "";
  const stem = /[^aeiou]e$/.test(w) ? w.slice(0, -1) : /^(run|get|set|put)$/.test(w) ? w + w.slice(-1) : w;
  const out = `${stem}ing`;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

const ING: Record<string, string> = { Read: "Reading", Edit: "Editing", Write: "Writing", Search: "Searching" };

/**
 * What the agent is on this moment, for the one line a run shows while it
 * works: the newest thing in it, said as something underway. "Reading
 * Panel.tsx", "Running npm test", "Taking screenshot", or the first line of
 * the thought coming in.
 */
export function nowDoing(blocks: Block[]): string | null {
  const block = blocks.at(-1);
  if (!block) return null;
  if (block.role === "reasoning") return summarize(block.text) || "Thinking";
  if (block.role === "question") return isOpen(block) ? "Waiting for your answer" : block.text;
  if (block.role === "approval") return isOpen(block) ? "Waiting for your approval" : prettyTitle(block.text);
  if (block.role !== "tool") return null;
  const line = toolLine(block);
  const detail = detailOf(block);
  if (detail?.kind === "command") return running(line.text);
  if (detail?.kind === "mcp") {
    const [verb = "", ...rest] = detail.tool.replace(/[_-]/g, " ").split(" ");
    return [ing(verb), ...rest].join(" ");
  }
  if (detail?.kind === "fetch") return `Reading ${line.text}`;
  if (line.verb) return `${ING[line.verb] ?? line.verb} ${line.text}`;
  return line.text || null;
}

/** A command longer than this is named by its program alone. */
const COMMAND_MAX = 40;

/**
 * A command as the line says it: whole when short, else by the program it
 * runs ("Running grep"), since the middle of a long one tells nothing at a
 * glance. A leading `cd <dir> &&` and `NAME=value` set no program of their own.
 */
function running(command: string): string {
  const bare = command.replace(/^(?:\s*cd\s+\S+\s*(?:&&|;)\s*)+/, "").trim();
  if (bare.length <= COMMAND_MAX) return `Running ${bare || command}`;
  const program = bare
    .split(/\s+/)
    .find((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
    ?.split("/")
    .pop();
  return program ? `Running ${program}` : "Running command";
}

function decap(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** The first line of a thought, markdown noise stripped, for the folded row. */
export function summarize(text: string, max = 96): string {
  const line =
    plainMentions(text)
      .split("\n")
      .map((row) => row.replace(/^[#>\-*\s]+/, "").replace(/[*_`]/g, "").trim())
      .find((row) => row.length > 0) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * A thought without the line its folded row already shows, so opening it does
 * not say that line twice. Nothing when the thought was only that line.
 */
export function afterSummary(text: string): string {
  // A first line the row had to cut short is not said yet: keep it all.
  if (summarize(text).endsWith("…")) return text;
  const lines = text.split("\n");
  const first = lines.findIndex((row) => row.trim().length > 0);
  if (first < 0) return "";
  return lines.slice(first + 1).join("\n").replace(/^\s*\n/, "").trimEnd();
}
