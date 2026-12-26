import type { Block, SubagentState } from "./blocks";
import { fileOf, hostOf } from "./paths";
import { capitalized, firstLine, plainLine } from "./plainText";
import type { ToolDetail } from "./protocol";

/** What a step was, for its picture. */
export type StepKind = "command" | "file" | "edit" | "search" | "web" | "connector" | "list" | "thought" | "note" | "tool";

const KINDS: Partial<Record<ToolDetail["kind"], StepKind>> = { command: "command", file: "file", edit: "edit", search: "search", fetch: "web", mcp: "connector", todo: "list", plan: "list" };

export function stepKind(block: Block): StepKind {
  if (block.role === "reasoning") return "thought";
  if (block.role === "assistant" || block.role === "system") return "note";
  const kind = block.tool?.detail?.kind;
  return (kind && KINDS[kind]) ?? "tool";
}

const spaced = (name: string) => name.replace(/[_-]+/g, " ").trim();
/** `claude_ai_Gmail` is Gmail. */
const serverName = (server: string) => capitalized(spaced(server.replace(/^(?:claude_ai_|plugin_)/, "")));

/** What a call is called when it tells no more of itself: its title, without the names that only the CLI uses. */
export function callTitle(title: string, name = ""): string {
  const crew = /^(?:mcp__crew__|crew_)([a-z][a-z_]*)$/.exec(title);
  if (crew) return capitalized(spaced(crew[1]!));
  const raw = /^mcp__(.+?)__(.+)$/.exec(title) ?? (title.includes(" \u00b7 ") ? /^mcp__(.+?)__(.+)$/.exec(name) : null);
  if (raw) return `${serverName(raw[1]!)}: ${spaced(raw[2]!)}`;
  const signed = /^(?:mcp__crew__|crew_)/.test(name) ? /^Crew ([a-z].*)$/.exec(title) : null;
  return signed ? capitalized(signed[1]!) : title;
}

/** What a call is, by the name it has while its words are still being written and there is only that to go by. */
const WRITING: Record<string, string> = {
  bash: "Running a command",
  read: "Reading a file",
  edit: "Editing a file",
  multiedit: "Editing a file",
  notebookedit: "Editing a file",
  write: "Writing a file",
  glob: "Looking for files",
  grep: "Searching",
  websearch: "Searching the web",
  webfetch: "Opening a page",
  askuserquestion: "Writing a question",
  // Crew's own, by its title.
  message: "Writing a message",
};

/** What a command printed. Claude is told so when it was nothing, which is not something it printed. */
export const printed = (output = ""): string => (/^\(\w+ completed with no output\)$/.test(output.trim()) ? "" : output);

/** What a step did, or is doing (`now`), in a line. */
export function stepText(block: Block, now = false): string {
  if (block.role === "reasoning") return now ? "Thinking" : "Thought";
  // One that was given is the call it was for, that never got to start.
  if (block.role === "approval") return block.approval?.decided === "deny" ? `Not allowed: ${block.text}` : callTitle(block.text, block.approval?.name);
  if (block.role !== "tool") return firstLine(block.text);
  const { tool } = block;
  const said = (doing: string, did: string, what: string) => `${now ? doing : did} ${what}`;
  const { detail } = tool!;
  switch (detail?.kind) {
    case "command":
      return said("Running", "Ran", firstLine(detail.command));
    case "file":
      return said("Reading", "Read", fileOf(detail.path));
    case "edit":
      return /write|create/i.test(tool!.name) ? said("Writing", "Wrote", fileOf(detail.path)) : said("Editing", "Edited", fileOf(detail.path));
    case "search":
      return said("Searching for", "Searched for", detail.query);
    case "fetch":
      return said("Opening", "Opened", detail.title?.trim() || hostOf(detail.url));
    case "mcp":
      return `${serverName(detail.server)}: ${spaced(detail.tool)}`;
    case "todo":
      return now ? (detail.items.find((item) => item.status === "inProgress")?.text ?? "Planning") : "Updated its list";
    case "plan":
      return now ? "Planning" : "Made a plan";
    case "crew": {
      const who = detail.targets[0]?.name;
      if (detail.verb === "list_peers") return said("Looking at", "Looked at", "who is in the workspace");
      if (detail.verb === "read_session" && who) return said("Reading", "Read", who);
      return callTitle(tool!.title, tool!.name);
    }
    default:
      return (now && WRITING[tool!.title.toLowerCase()]) || callTitle(tool!.title || block.text || tool!.name, tool!.name);
  }
}

/** From here on, how long it took says more than how many calls it was. */
const LONG_MS = 60_000;

/** What several steps were, in a line: the one it is on, while it is `live`. */
export function workText(steps: readonly Block[], live: boolean, ms: number | null): string {
  // Of several calls written at once the first is the one that runs. The others wait for it, or to be allowed.
  const going = steps.find((step) => step.tool?.status === "pending");
  if (live) return stepText(going ?? steps.at(-1)!, true);
  const did = steps.filter((step) => step.tool?.status !== "pending");
  if (did.length === 0) return stepText(going!, true);
  if (did.length === 1) return stepText(did[0]!);
  if (ms !== null && ms >= LONG_MS) return `Worked for ${howLong(ms)}`;
  const tools = did.filter((step) => step.tool || step.approval).length;
  if (tools === 0) return ms === null ? "Worked" : `Worked for ${howLong(ms)}`;
  return tools === 1 ? "Ran 1 tool" : `Ran ${tools} tools`;
}

/** Whether a step failed, by its own account or by its command's. */
export function stepFailed(block: Block): boolean {
  if (block.tool?.status === "failed") return true;
  const detail = block.tool?.detail;
  return detail?.kind === "command" && detail.exitCode !== undefined && detail.exitCode !== 0;
}

/** Whether a step opens onto something its line does not say. */
export function stepOpens(block: Block): boolean {
  if (block.files?.length) return true;
  if (block.role === "reasoning") return block.text.trim() !== "";
  if (block.role !== "tool") return block.text.trim() !== firstLine(block.text);
  const detail = block.tool?.detail;
  switch (detail?.kind) {
    case "command":
    case "file":
    case "edit":
      return true;
    case "search":
    case "fetch":
      return Boolean(detail.output?.trim());
    case "mcp":
      return Boolean(detail.input?.trim() || detail.output?.trim());
    case "todo":
      return detail.items.length > 0;
    case "plan":
    case "output":
      return detail.text.trim() !== "";
    default:
      return false;
  }
}

/** Where a subagent is. One in the background returned its call at once, so until it reports it is still at it. */
export function agentState(block: Block): SubagentState {
  const detail = block.tool?.detail;
  if (detail?.kind !== "agent") return "done";
  if (detail.state) return detail.state;
  const status = block.tool!.status;
  if (status === "pending") return "running";
  if (status === "completed") return detail.background && !detail.output ? "running" : "done";
  return status === "failed" ? "failed" : "stopped";
}

/** Whom a bot's message to the person is for, as it is written in the call. */
export const isPerson = (to: string) => to.trim().toLowerCase() === "user";

/** One line of what happened: who or what, what was said, and all of it when it is more than a line. */
export type Happened = { what: string; text: string; whole: string; state: SubagentState };

const ACTS: Record<string, string> = { interrupt_session: "Interrupted", stop_session: "Stopped", start_sessions: "Started" };
const UPDATES: Record<string, string> = { rename: "Renamed", delete: "Deleted", effort: "Set the effort of" };

export function happened(block: Block): Happened {
  const detail = block.tool?.detail;
  const status = block.tool?.status;
  const state: SubagentState = status === "failed" ? "failed" : status === "pending" ? "running" : "done";
  const line = (what: string, text: string, more: Partial<Happened> = {}): Happened => ({ what, text: plainLine(text), whole: text.trim(), state, ...more });

  if (block.fromBot) return line(`${block.fromBot.name || "Someone"} wrote`, block.text);
  if (detail?.kind === "agent") {
    const said = [detail.prompt, detail.output].filter(Boolean).join("\n\n");
    const state = agentState(block);
    return line(detail.description || detail.agentType || "Agent", "", { whole: said, state, text: state === "running" ? (detail.activity ?? "") : "" });
  }
  if (detail?.kind === "message") {
    const who = isPerson(detail.to) ? "you" : (detail.toName ?? detail.to);
    if (detail.error) return line(`Could not write to ${who}`, detail.error, { whole: `${detail.error}\n\n${detail.text}`, state: "failed" });
    if (detail.what === "handoff") return line(`Handed over ${who}`, detail.text);
    return line(`${detail.what ? "Started" : "Wrote to"} ${who}`, detail.text, detail.report ? { whole: `${detail.text}\n\n${detail.report}` } : {});
  }
  if (detail?.kind === "crew") {
    const act = ACTS[detail.verb] ?? UPDATES[detail.note ?? ""];
    const who = detail.targets.map((target) => target.name).join(", ");
    return act && who ? line(`${act} ${who}`, detail.text ?? "") : line(callTitle(block.tool!.title, block.tool!.name), detail.text ?? "");
  }
  return line("", block.text, block.kind === "error" ? { state: "failed" } : {});
}

/** "8 seconds", "2 minutes", "1 hour 4 minutes": how long, in words. */
export function howLong(ms: number): string {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return count(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return count(minutes, "minute");
  const rest = minutes % 60;
  return `${count(Math.floor(minutes / 60), "hour")}${rest ? ` ${count(rest, "minute")}` : ""}`;
}

/** "0.4s", "12s", "3m 12s": how long a step took, at the end of its line. */
export function howShort(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)}m${rest ? ` ${rest}s` : ""}`;
}
