import { botLabel } from "./botNames";
import type { Block, TodoItem, ToolDetail } from "./protocol";
import { bareServerName } from "./serverNames";

export type { ToolDetail };

/** The collapsed row: one line, and whether it reads as code. */
export type ToolLine = {
  text: string;
  /** What the call did, ahead of a bare path or query that would not say. */
  verb?: string | undefined;
  /** Commands and paths are monospace; prose is not. */
  mono: boolean;
  /** Dim trailer: a line range, a diff tally, a match count. */
  suffix?: string | undefined;
  failed?: boolean | undefined;
};

export function detailOf(block: Block): ToolDetail | undefined {
  return block.tool?.detail;
}

/** `/home/me/crew/src/App.tsx` reads as `src/App.tsx` once you know the repo. */
function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= 3 ? path.replace(/^\//, "") : parts.slice(-3).join("/");
}

function firstLine(text: string): string {
  return text.split("\n").find((line) => line.trim().length > 0) ?? "";
}

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * `mcp__chrome-devtools__take_snapshot` reads as `chrome-devtools: take
 * snapshot`. The daemon already titles new calls this way; transcripts from
 * before it did still carry the raw name.
 */
export function mcpLabel(server: string, tool: string): string {
  const host = bareServerName(server).replace(/_/g, " ");
  return `${host}: ${tool.replace(/[_-]/g, " ")}`;
}

export function prettyTitle(title: string, name?: string): string {
  const crew = crewTitle(title, name);
  if (crew) return crew;
  const raw = /^mcp__(.+?)__(.+)$/.exec(title);
  if (raw) return mcpLabel(raw[1]!, raw[2]!);
  // A title saved with the old separator (a middle dot) is written again from the call's name.
  const named = /^mcp__(.+?)__(.+)$/.exec(name ?? "");
  if (!named) return title;
  const label = mcpLabel(named[1]!, named[2]!);
  return title === label.replace(": ", " \u00b7 ") ? label : title;
}

const capitalized = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * A Crew tool's title from before crewd stopped putting the app's name in
 * front of its own tools: `Crew start process web` reads `Start process web`,
 * and an older transcript's raw `mcp__crew__list_peers` reads `List peers`.
 */
function crewTitle(title: string, name: string | undefined): string | null {
  const signed = name && /^(?:mcp__crew__|crew_)/.test(name) ? /^Crew ([a-z].*)$/.exec(title) : null;
  if (signed) return capitalized(signed[1]!);
  const raw = /^(?:mcp__crew__|crew_)([a-z][a-z_]*)$/.exec(title);
  return raw ? capitalized(raw[1]!.replace(/_/g, " ")) : null;
}

export function todoTally(items: TodoItem[]): string {
  const done = items.filter((item) => item.status === "completed").length;
  return `${done}/${items.length} done`;
}

/**
 * What the row says when folded. Falls back to the provider's own title when a
 * tool carries no detail, which keeps every pre-detail transcript readable.
 */
export function toolLine(block: Block): ToolLine {
  const detail = detailOf(block);
  const failed = block.tool?.status === "failed";
  const title = prettyTitle(block.tool?.title ?? block.text, block.tool?.name);
  if (!detail) return { text: title, mono: false, failed };

  switch (detail.kind) {
    // Drawn as its title until the orchestration rows land.
    case "crew":
      return { text: title, mono: false, failed };
    case "command": {
      const failedRun = failed || (detail.exitCode !== undefined && detail.exitCode !== 0);
      return {
        text: firstLine(detail.command),
        mono: true,
        failed: failedRun,
      };
    }
    case "file": {
      const range =
        detail.lineStart !== undefined && detail.lineEnd !== undefined
          ? `${detail.lineStart}–${detail.lineEnd}`
          : undefined;
      return { text: shortPath(detail.path), verb: "Read", mono: true, suffix: range, failed };
    }
    case "edit": {
      // Show what the provider counted and nothing else: "+0 −0" would read as
      // a write that changed nothing, and a write does not know what it replaced.
      const parts = [
        detail.added === undefined ? null : `+${detail.added}`,
        detail.removed === undefined ? null : `−${detail.removed}`,
      ].filter((part): part is string => part !== null);
      return {
        text: shortPath(detail.path),
        verb: /write|create/i.test(block.tool?.name ?? "") ? "Write" : "Edit",
        mono: true,
        suffix: parts.length > 0 ? parts.join(" ") : undefined,
        failed,
      };
    }
    case "search":
      return {
        text: detail.query,
        verb: "Search",
        mono: true,
        suffix: detail.matches === undefined ? undefined : matchLabel(detail.matches),
        failed,
      };
    case "fetch": {
      // A page with no title of its own is named by its host; saying it twice tells nothing.
      const site = host(detail.url);
      const text = detail.title?.trim() || site;
      return { text, mono: false, suffix: text.includes(site) ? undefined : site, failed };
    }
    case "message":
      return { text: firstLine(detail.text), mono: false, suffix: `to ${botLabel(detail.to)}`, failed };
    case "todo": {
      // What the agent is on now says more than the word "todos" does.
      const current = detail.items.find((item) => item.status === "inProgress");
      return { text: current?.text ?? "To-do list", mono: false, suffix: todoTally(detail.items), failed };
    }
    case "agent":
      return { text: detail.description, mono: false, suffix: detail.agentType, failed };
    case "mcp":
      return { text: mcpLabel(detail.server, detail.tool), mono: false, failed };
    case "plan":
      return { text: "Plan", mono: false, suffix: undefined, failed };
    // The result is the body, never the line: a JSON answer's first line is `[`.
    case "output":
      return { text: title, mono: false, failed };
  }
}

function matchLabel(matches: number): string {
  return matches === 1 ? "1 match" : `${matches} matches`;
}

function filled(text: string | undefined): boolean {
  return Boolean(text?.trim());
}

/**
 * Whether opening the row shows anything the folded line did not. A row with
 * nothing behind it gets no chevron and no hit target.
 */
export function hasBody(block: Block): boolean {
  const detail = detailOf(block);
  if (!detail) return false;
  switch (detail.kind) {
    case "crew":
      return false;
    case "command":
      return filled(detail.output) || detail.command.includes("\n");
    case "file":
      return filled(detail.preview);
    case "edit":
      return (detail.hunks?.length ?? 0) > 0;
    case "search":
    case "fetch":
      return filled(detail.output);
    // Both sides trimmed: an indented single line is still a single line, and
    // opening the row would show exactly what the row already shows.
    case "message":
      return detail.text.trim() !== firstLine(detail.text).trim();
    case "todo":
      return detail.items.length > 0;
    case "agent":
      return filled(detail.prompt) || filled(detail.output);
    case "mcp":
      return filled(detail.input) || filled(detail.output);
    case "plan":
    case "output":
      return filled(detail.text);
  }
}

/** What kind of glyph a row wears, read off the detail rather than the name. */
export type ToolGlyphKind = Exclude<ToolDetail["kind"], "output" | "crew"> | null;

export function glyphKind(block: Block): ToolGlyphKind {
  const kind = detailOf(block)?.kind;
  return kind === undefined || kind === "output" || kind === "crew" ? null : kind;
}

/** The clip marker the daemon appends when a payload was cut. */
const CLIPPED = /\n… (\d+) more bytes$/;

/** Body text split from the "… N more bytes" trailer the daemon may have added. */
export function splitClip(text: string): { body: string; dropped: number | null } {
  const match = CLIPPED.exec(text);
  if (!match) return { body: text, dropped: null };
  return { body: text.slice(0, match.index), dropped: Number(match[1]) };
}

/** How many lines a tool's output shows before it folds the rest. */
export const FOLD_LINES = 24;

/**
 * The lines a long payload shows until it is asked for the rest. A payload
 * that is only a few lines over shows whole: a button that reveals three
 * lines costs more than the lines do.
 */
export function foldLines(text: string, max = FOLD_LINES): { head: string; hidden: number } {
  const lines = text.split("\n");
  if (lines.length <= max + 4) return { head: text, hidden: 0 };
  return { head: lines.slice(0, max).join("\n"), hidden: lines.length - max };
}

/** A result that is JSON, laid out to be read; anything else is `null`. */
export function asJson(text: string): string | null {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

/** A path's extension as the highlighter's language, when it has one. */
export function langProp(path: string): { lang?: string } {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { lang: name.slice(dot + 1) } : {};
}
