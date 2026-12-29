import type { Block, SubagentState } from "./blocks";
import { gistOf, knownFor, type Known } from "./commands";
import { plainName } from "./connectors";
import { fileOf, folderOf, hostOf } from "./paths";
import { capitalized, firstLine, plainLine } from "./plainText";
import type { ToolDetail } from "./protocol";

/** What a step was. */
export type StepKind = Known | "command" | "edit" | "read" | "search" | "web" | "page" | "app" | "browser" | "plan" | "ready" | "thought" | "note" | "tool";

const KINDS: Partial<Record<ToolDetail["kind"], StepKind>> = { file: "read", edit: "edit", fetch: "page", mcp: "app", todo: "plan", plan: "plan" };
const kinds = new WeakMap<Block, StepKind>();

function readKind({ role, tool }: Block): StepKind {
  if (role === "reasoning") return "thought";
  if (role === "assistant" || role === "system") return "note";
  const detail = tool?.detail;
  if (detail?.kind === "command") return knownFor(detail.command) ?? "command";
  if (detail?.kind === "search") return /web_?search/i.test(tool!.name) ? "web" : "search";
  if (/^mcp__crew__(?:browser_|(?:open|close|show|release)_tab$|list_tabs$)/.test(tool?.name ?? "")) return "browser";
  return (detail && KINDS[detail.kind]) ?? (tool && !detail ? bareKind(tool) : "tool");
}

/** A call with no detail: its provider sends none, or its words are still being written. */
function bareKind({ name, title }: NonNullable<Block["tool"]>): StepKind {
  if (/^(?:bash|shell)$/i.test(name)) return "command";
  if (/^(?:x|web) search\b/i.test(title)) return "web";
  // Grok's: the pattern it looked for is the title, or the tools it asked for.
  if (name === "search") return /^search tools\b/i.test(title) ? "ready" : "search";
  return name === "ToolSearch" ? "ready" : pageIn(title) ? "page" : "tool";
}

const pageIn = (title: string) => /^Fetch:? (https?:\/\/\S+)$/i.exec(title)?.[1] ?? "";

/** A block that changes is another one, so what it is is read once. */
export function stepKind(block: Block): StepKind {
  let kind = kinds.get(block);
  if (!kind) kinds.set(block, (kind = readKind(block)));
  return kind;
}

const spaced = (name: string) => name.replace(/[_-]+/g, " ").trim();
/** `claude_ai_Gmail` is Gmail. */
const serverName = (server: string) => capitalized(spaced(server.replace(/^(?:claude_ai_|plugin_)/, "")));
/** An app by the name people know it by. */
const appName = (server: string) => plainName(serverName(server)).replace(/(?<= )[a-z]/g, (letter) => letter.toUpperCase());

/** What a call is called when it tells no more of itself: its title, without the names that only the CLI uses. */
export function callTitle(title: string, name = ""): string {
  const crew = /^(?:mcp__crew__|crew_)([a-z][a-z_]*)$/.exec(title);
  if (crew) return capitalized(spaced(crew[1]!));
  const raw = /^mcp__(.+?)__(.+)$/.exec(title) ?? (title.includes(" \u00b7 ") ? /^mcp__(.+?)__(.+)$/.exec(name) : null);
  if (raw) return `${serverName(raw[1]!)}: ${spaced(raw[2]!)}`;
  const signed = /^(?:mcp__crew__|crew_)/.test(name) ? /^Crew ([a-z].*)$/.exec(title) : null;
  return signed ? capitalized(signed[1]!) : title;
}

/** How a conversation is called, by the id a call names it by (or its first eight characters). */
export type Names = (id: string) => string | undefined;

/** The first word of what a call is titled, as it is told when it is done. */
const PAST: Record<string, string> = {
  Add: "Added", Click: "Clicked", Close: "Closed", Delegate: "Delegated", Delete: "Deleted", Find: "Found", Go: "Went", Hover: "Hovered", Interrupt: "Interrupted",
  List: "Listed", Load: "Loaded", Message: "Messaged", Open: "Opened", Press: "Pressed", Read: "Read", Reload: "Reloaded", Save: "Saved", Scroll: "Scrolled",
  Screenshot: "Took a screenshot of", Search: "Searched", Select: "Selected", Show: "Showed", Release: "Released", Start: "Started", Stop: "Stopped", Type: "Typed", Update: "Updated", Wait: "Waited",
};
const pastOf = (title: string) => title.replace(/^[A-Z][a-z]+/, (word) => PAST[word] ?? word);

/** What Crew's own calls are, when their title only says what they were asked: by the call, as it is told when it is done. */
const CREW: Record<string, string> = {
  list_peers: "Checked who is in the workspace",
  list_models: "Listed the models",
  list_processes: "Listed the processes",
  list_tabs: "Listed the browser tabs",
  close_tab: "Closed the tab",
  browser_evaluate: "Ran a script on the page",
};

/** The calls that are about a conversation, by how they are told once there is a name for it: `a` when there is none. */
const ABOUT: Record<string, [verb: string, a: string]> = {
  read_session: ["Read", "a conversation"],
  stop_session: ["Stopped", "a conversation"],
  interrupt_session: ["Interrupted", "a conversation"],
  send_message: ["Messaged", "another agent"],
};
const SESSION = /^[A-Z][a-z]+(?: ([0-9a-f]{8}(?:-[0-9a-f]{4}){0,3}(?:-[0-9a-f]{12})?))?$/;
const ID = / (?:process )?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g;

/** What a call of Crew's is called in a line that anyone can read: by the one it was for, when it can be told, and with its verb in the past. */
function crewDone({ role, tool }: Block, names?: Names): string {
  const short = /^(?:mcp__crew__|crew_)([a-z][a-z_]*)$/.exec(tool?.name ?? "")?.[1];
  if (!tool || !short || role === "approval") return "";
  if (CREW[short]) return CREW[short];
  const about = ABOUT[short];
  if (about) {
    const detail = tool.detail;
    if (detail?.kind === "message" && isPerson(detail.to)) return "Wrote to you";
    const id = SESSION.exec(tool.title)?.[1];
    const name = (detail?.kind === "message" && detail.toName) || (id && names?.(id)) || "";
    return `${about[0]} ${name || about[1]}`;
  }
  // An id says nothing: what it was for is a thing of its kind.
  return pastOf(tool.title).replace(ID, " a process");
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

/** What its author says a command is for, in a few words. */
export function describedAs(block: Block): string {
  const detail = block.tool?.detail;
  return detail?.kind === "command" ? firstLine(detail.description ?? "") : "";
}

/** What a step was about, when that has a name: the file, the site, the app. */
export function nameOf({ tool }: Block): string {
  const detail = tool?.detail;
  if (detail?.kind === "file" || detail?.kind === "edit") return fileOf(detail.path);
  if (detail?.kind === "fetch") return hostOf(detail.url);
  if (detail?.kind === "mcp") return appName(detail.server);
  return tool && !detail && pageIn(tool.title) ? hostOf(pageIn(tool.title)) : "";
}

/** A picture the agent took is named by an id. */
const PICTURE = /^[0-9a-f]{8}-[0-9a-f-]{27}\.(?:png|jpe?g|webp|gif)$/i;
/** The folder a provider that sends no detail lists, as the title. */
const folderIn = ({ tool }: Block) => (tool && !tool.detail ? (/^List (\/\S.*)$/.exec(tool.title)?.[1] ?? "") : "");

const made = (block: Block) => /write|create/i.test(block.tool!.name);

/** What a step did, or is doing (`now`), in a line anyone can read: the command itself, and all it printed, are in what it opens. */
export function stepText(block: Block, now = false, names?: Names): string {
  const said = (doing: string, did: string) => (now ? doing : did);
  const { tool } = block;
  const detail = tool?.detail;
  switch (stepKind(block)) {
    case "thought":
      return said("Thinking", "Thought");
    case "note":
      return plainLine(block.text);
    case "tests":
      return said("Running the tests", "Ran the tests");
    case "install":
      return said("Installing packages", "Installed packages");
    case "build":
      return said("Building the project", "Built the project");
    case "commit":
      return said("Committing the changes", "Committed the changes");
    case "push":
      return said("Pushing the changes", "Pushed the changes");
    case "command":
      return describedAs(block) || said("Running a command", "Ran a command");
    case "read":
      return `${said("Reading", "Read")} ${PICTURE.test(nameOf(block)) ? "a screenshot" : nameOf(block)}`;
    case "edit":
      return `${made(block) ? said("Writing", "Wrote") : said("Editing", "Edited")} ${nameOf(block)}`;
    case "search":
      return said("Searching the project", "Searched the project");
    case "web":
      return `${said("Searching", "Searched")} the web${detail?.kind === "search" && detail.query ? ` for “${firstLine(detail.query)}”` : ""}`;
    case "page":
      return `${said("Looking at", "Looked at")} ${nameOf(block)}`;
    case "app":
      return `${said("Using", "Used")} ${nameOf(block)}`;
    case "browser":
      return now ? "Using the browser" : crewDone(block, names) || "Used the browser";
    case "plan":
      if (detail?.kind !== "todo") return said("Planning", "Made a plan");
      return now ? (detail.items.find((item) => item.status === "inProgress")?.text ?? "Planning") : "Updated its list";
    case "ready":
      return said("Getting its tools ready", "Got its tools ready");
    case "tool":
      // One that was given is the call it was for, that never got to start.
      if (block.role === "approval") return block.approval?.decided === "deny" ? `Not allowed: ${block.text}` : callTitle(block.text, block.approval?.name);
      if (!tool) return firstLine(block.text);
      if (!now && (crewDone(block, names) || folderIn(block))) return crewDone(block, names) || "Listed a folder";
      return (now && WRITING[tool.title.toLowerCase()]) || callTitle(tool.title || block.text || tool.name, tool.name);
  }
}

/** A folder as short as it is still told: from where the agent works, or from home. */
const placeOf = (path: string, cwd: string) => shortPlace(folderOf(path), cwd);
const shortPlace = (folder: string, cwd: string) => {
  if (cwd && (folder === cwd || folder.startsWith(`${cwd}/`))) return folder.slice(cwd.length + 1);
  return folder.replace(/^\/(?:home|Users)\/[^/]+(?=\/|$)/, "~");
};

/** What there was to a step, after what it was: the command, where the file is, what was looked for. Nothing when its line says it all. */
export function stepDetail(block: Block, cwd = ""): string {
  const detail = block.tool?.detail;
  const kind = stepKind(block);
  if (kind === "thought") return plainLine(block.text);
  if (kind === "browser") return /^mcp__crew__browser_evaluate$/.test(block.tool!.name) ? firstLine(/^Run (.*) on the page$/s.exec(block.tool!.title)?.[1] ?? "") : "";
  switch (detail?.kind) {
    case "command":
      return gistOf(detail.command);
    case "file":
      return placeOf(detail.path, cwd);
    case "edit": {
      const lines = detail.added !== undefined && detail.removed !== undefined && !stepFailed(block) ? `+${detail.added} \u2212${detail.removed}` : "";
      return [lines, placeOf(detail.path, cwd)].filter(Boolean).join(" \u00b7 ");
    }
    case "search":
      return kind === "web" ? "" : firstLine(detail.query);
    case undefined:
      // Where a provider sends only the pattern, or the folder, as the title.
      return kind === "search" ? firstLine(block.tool?.title ?? "") : shortPlace(folderIn(block), cwd);
    case "fetch":
      return detail.title?.trim() || detail.url.replace(/^https?:\/\/|\/$/g, "");
    case "mcp":
      return capitalized(spaced(detail.tool.replace(/(?<=[a-z])(?=[A-Z])/g, " ")).toLowerCase());
    case "todo":
      return `${detail.items.filter((item) => item.status === "completed").length} of ${detail.items.length} done`;
    case "plan":
      return plainLine(detail.text);
    default:
      return "";
  }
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

/** One line of what happened: what, without a name in it, whom it is about, what was said, and all of it when it is more than a line. */
export type Happened = { what: string; who: string[]; text: string; whole: string; state: SubagentState };

const ACTS: Record<string, string> = { interrupt_session: "Interrupted", stop_session: "Stopped", start_sessions: "Started" };
const UPDATES: Record<string, string> = { rename: "Renamed", delete: "Deleted", effort: "Set the effort of" };

export function happened(block: Block): Happened {
  const detail = block.tool?.detail;
  const status = block.tool?.status;
  const state: SubagentState = status === "failed" ? "failed" : status === "pending" ? "running" : "done";
  const line = (what: string, text: string, more: Partial<Happened> = {}): Happened => ({ what, who: [], text: plainLine(text), whole: text.trim(), state, ...more });

  if (block.fromBot) return line("Got a message", block.text, { who: named(block.fromBot.name) });
  if (detail?.kind === "agent") {
    const said = [detail.prompt, detail.output].filter(Boolean).join("\n\n");
    const state = agentState(block);
    return line("Started 1 agent", "", { who: named(detail.description || detail.agentType), whole: said, state, text: state === "running" ? (detail.activity ?? "") : "" });
  }
  if (detail?.kind === "message") {
    const toPerson = isPerson(detail.to);
    const who = toPerson ? [] : named(detail.toName ?? detail.to);
    if (detail.error) {
      const what = detail.what ? "Could not start an agent" : toPerson ? "Could not write to you" : "Could not send a message";
      return line(what, detail.error, { who, whole: `${detail.error}\n\n${detail.text}`, state: "failed" });
    }
    if (detail.what === "handoff") return line("Handed over 1 session", detail.text, { who });
    const what = detail.what ? "Started 1 agent" : toPerson ? "Wrote to you" : "Sent a message";
    return line(what, detail.text, { who, ...(detail.report && { whole: `${detail.text}\n\n${detail.report}` }) });
  }
  if (detail?.kind === "crew") {
    const act = ACTS[detail.verb];
    const update = UPDATES[detail.note ?? ""];
    const who = detail.targets.flatMap(({ name }) => named(name));
    const count = detail.targets.length;
    if (!count || !(act || update)) return line(callTitle(block.tool!.title, block.tool!.name), detail.text ?? "", { who });
    const what = `${act ?? update} ${count} ${act ? "agent" : "session"}${count === 1 ? "" : "s"}`;
    // The new name of a session is a name too.
    return line(what, detail.text ?? "", { who, ...(detail.note === "rename" && { text: "" }) });
  }
  return line("", block.text, block.kind === "error" ? { state: "failed" } : {});
}
const named = (name: string | undefined) => (name?.trim() ? [name.trim()] : []);
