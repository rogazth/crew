import { partsOf, viewOf, type AskFact, type AskPart, type AskView } from "./askView";
import type { Block } from "./blocks";
import { isRecord, LINE_MOST, nameOf, readerOf, type Input, type Reader } from "./callInput";
import { fileOf, folderOf, hostOf, placeSaid } from "./paths";
import { capitalized, firstLine } from "./plainText";
import { seenInLine } from "./seen";
import { callTitle } from "./steps";

/** Short enough for a title: a longer one is in the body. */
const fits = (text: string) => text.length <= 80 && !text.includes("\n");

/** What opencode asks for besides what the call says, such as a folder that is not the chat's. */
function alsoAsks({ used }: Reader, { asks }: Input): AskFact[] {
  if (!isRecord(asks) || typeof asks.action !== "string") return [];
  used("asks");
  const { action, ...more } = asks;
  const touched = readerOf(more).words("resources");
  const left = readerOf(touched ? { ...more, resources: null } : more).rest();
  return [{ name: action === "external_directory" ? "Outside its folder" : `Also asks to ${nameOf(action).toLowerCase()}`, value: touched ?? "Yes" }, ...left.filter(({ name }) => name !== "Left empty")];
}

function commandView(input: Input, title: string): AskView {
  const reader = readerOf(input);
  const { words, line, used, usual, timed, rest } = reader;
  // Grok names its own tool again.
  if (/^bash$/i.test(String(input.variant))) used("variant");
  else timed("timeout");
  usual("run_in_background", "is_background", "dangerouslyDisableSandbox");
  const command = (words("command") ?? title).trim();
  const more = command.split("\n").filter((one) => one.trim()).length - 1;
  return viewOf("command", "Run a command", {
    line: line("description", "reason"),
    body: partsOf(command),
    facts: [...alsoAsks(reader, input), ...rest()],
    was: `Run ${firstLine(command)}${more > 0 ? ` and ${more} more ${more === 1 ? "line" : "lines"}` : ""}`,
  });
}

const PATHS = ["file_path", "filePath", "notebook_path", "target_file", "path"];
const CELLS: Record<string, string> = { delete: "Delete a cell of", insert: "Add a cell to", replace: "Edit a cell of" };

/** What goes away, and what takes its place. */
function sidesOf({ words, usual }: Reader): AskPart[] {
  const old = words("old_string", "oldString");
  const now = words("new_string", "newString", "content", "new_source", "patchText", "patch");
  usual("replace_all", "replaceAll", ...(old || now ? ["old_string", "oldString", "new_string", "newString"] : []));
  return [...(old ? [{ text: old, old: true }] : []), ...partsOf(now)];
}

type FileChange = { path: string; kind: string; movePath?: string | null };
const isFileChange = (one: unknown): one is FileChange => isRecord(one) && typeof one.path === "string" && ["add", "delete", "update"].includes(String(one.kind)) && (one.movePath == null || typeof one.movePath === "string");

/** What Codex does to the files besides editing them. `verb`: when it is all it does. */
function changesOf({ used }: Reader, { changes }: Input, paths: readonly string[]): { verb?: string; facts: AskFact[] } {
  if (!Array.isArray(changes) || !changes.every(isFileChange)) return { facts: [] };
  used("changes");
  const [only] = changes;
  if (paths.length === 1 && changes.length === 1 && only) {
    if (only.movePath) return { verb: "Move", facts: [{ name: "To", value: only.movePath }] };
    return { verb: only.kind === "delete" ? "Delete" : "Create", facts: [] };
  }
  const list = (name: string, which: FileChange[]) => (which.length > 0 ? [{ name, value: which.map(({ path, movePath }) => (movePath ? `${path} to ${movePath}` : path)).join("\n") }] : []);
  const stay = changes.filter(({ movePath }) => !movePath);
  return { facts: [...list("Deletes", stay.filter(({ kind }) => kind === "delete")), ...list("Moves", changes.filter(({ movePath }) => movePath)), ...list("Creates", stay.filter(({ kind }) => kind === "add"))] }; // prettier-ignore
}

function editView(name: string, input: Input, title: string): AskView {
  const reader = readerOf(input);
  const paths = Array.isArray(input.paths) ? input.paths.filter((path) => typeof path === "string") : [];
  const many = paths.length > 1;
  const path = reader.words(...PATHS) ?? (many ? undefined : paths[0]);
  reader.used("paths");

  const cell = CELLS[String(input.edit_mode)];
  if (cell) {
    reader.used("edit_mode");
    reader.usual("new_source");
  }
  const change = changesOf(reader, input, paths);
  const said = [name.toLowerCase(), title.toLowerCase()];
  const verb = cell ?? change.verb ?? capitalized(["delete", "move", "create", "write"].find((verb) => said.some((one) => one.startsWith(verb))) ?? "edit");

  const edits = Array.isArray(input.edits) && input.edits.every(isRecord) ? input.edits.map(readerOf) : [];
  if (edits.length > 0) reader.used("edits");
  const sides = [reader, ...edits].flatMap(sidesOf);
  const of = (at: number) => (edits.length > 1 ? `Change ${at + 1}, ` : "");
  const root = reader.words("grant_root", "grantRoot");
  const folder = path && folderOf(path);
  const inLine = folder && folder.length <= LINE_MOST;
  return viewOf("edit", `${verb} ${many ? `${paths.length} files` : path ? seenInLine(fileOf(path)) : "files"}`, {
    line: inLine ? folder : undefined,
    body: many ? [{ text: paths.join("\n") }, ...sides] : sides,
    facts: [...(folder && !inLine ? [{ name: "Folder", value: folder }] : []), ...change.facts, ...alsoAsks(reader, input), ...(root ? [{ name: "Write in", value: placeSaid(root) }] : []), ...edits.flatMap(({ rest }, at) => rest(of(at))), ...reader.rest()],
  });
}

/** What Codex wants to reach, the widest first. */
function accessFacts(permissions: unknown): AskFact[] {
  if (!isRecord(permissions)) return [];
  const [all, files] = [readerOf(permissions), isRecord(permissions.fileSystem) ? readerOf(permissions.fileSystem) : null];
  const network = isRecord(permissions.network) && permissions.network.enabled === true && Object.keys(permissions.network).length === 1;
  if (files) all.used("fileSystem");
  if (network) all.used("network");
  const list = (name: string, key: string): AskFact[] => {
    const paths = files?.words(key)?.split("\n") ?? [];
    return paths.length > 0 ? [{ name, value: paths.toSorted((a, b) => a.length - b.length).map(placeSaid).join("\n") }] : [];
  };
  return [...list("Write in", "write"), ...list("Read", "read"), ...(files?.rest("Files, ") ?? []), ...(network ? [{ name: "Use", value: "The network" }] : []), ...all.rest()];
}

/** What a call that waits for leave would do. */
export function permissionView({ text: title, approval }: Pick<Block, "text" | "approval">): AskView {
  const { name = "", input = {} } = approval ?? {};
  const tool = name.toLowerCase();
  if (/^(bash|shell)$/.test(tool)) return commandView(input, title);
  if (/^(edit|multiedit|write|notebookedit|patch|apply_patch|delete|move)$/.test(tool)) return editView(name, input, title);
  // One that could not say its tool names it in the title: "web_fetch: https://…".
  const inTitle = /^([\w-]+): (.+)$/s.exec(title);
  if (/^(tool)?$/.test(tool) && inTitle) return permissionView({ text: inTitle[2]!, approval: { requestId: 0, name: inTitle[1]!, input } });

  const { words, line, used, rest } = readerOf(input);
  if (/^mcp__/.test(name)) return viewOf("connector", callTitle(name), { facts: rest() });
  if (tool === "read") {
    const path = words(...PATHS);
    const folder = path && folderOf(path);
    const inLine = folder && folder.length <= LINE_MOST;
    return viewOf("file", path ? `Read ${seenInLine(fileOf(path))}` : "Read a file", { line: inLine ? folder : undefined, facts: [...(folder && !inLine ? [{ name: "Folder", value: folder }] : []), ...rest()] });
  }
  if (/^(glob|grep|search|list|ls)$/.test(tool)) {
    const query = words("pattern", "query");
    return viewOf("search", query && fits(query) ? `Search for ${query}` : "Search the files", { line: line("path"), body: query && !fits(query) ? partsOf(query) : [], facts: rest() });
  }
  if (/^(webfetch|web_fetch|fetch)$/.test(tool)) {
    const url = words("url") ?? /https?:\S+/.exec(title)?.[0];
    return viewOf("web", url && fits(hostOf(url)) ? `Open ${hostOf(url)}` : "Open a page", { body: partsOf(url), facts: rest() });
  }
  if (/^(websearch|web_search)$/.test(tool)) {
    const query = words("query");
    return viewOf("web", query && fits(query) ? `Search the web for ${query}` : "Search the web", { body: query && !fits(query) ? partsOf(query) : [], facts: rest() });
  }
  if (tool === "permissions") {
    used("permissions");
    return viewOf("access", "Have more access", { line: line("reason"), facts: [...accessFacts(input.permissions), ...rest()] });
  }
  if (tool === "external_directory") return viewOf("access", "Work outside its folder", { body: partsOf(words("resources", "paths", "path")), facts: rest() });
  if (tool === "exitplanmode") return viewOf("plan", "Go ahead with this plan", { prose: true, body: partsOf(words("plan")), facts: rest() });
  if (/^(task|agent)$/.test(tool)) return viewOf("agent", "Start an agent", { prose: true, line: line("description"), body: partsOf(words("prompt")), facts: rest() });
  if (tool && tool !== "tool") return viewOf("tool", `Use ${nameOf(name).toLowerCase()}`, { facts: rest() });
  return viewOf("tool", fits(title) ? capitalized(title || "Use a tool") : "Use a tool", { body: fits(title) ? [] : partsOf(title), facts: rest() });
}
