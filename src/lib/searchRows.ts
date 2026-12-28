import type { LineMatch, ProjectFile, SearchHit } from "./protocol";

/** What the Search page is narrowed to. */
export type Kind = "all" | "messages" | "files";

/** A chat, and where in it the words are: the last said first. */
export type ChatFinds = { key: string; chat: string; hits: readonly SearchHit[] };
/** A file with that name, or that says it. */
export type FileFinds = { key: string; envId: string; path: string; folder: string; lines: readonly LineMatch[] };

/** What was found of a kind, in the order it came. `late`: what it is called when there was something of its kind, and more under it, before it came. */
export type Section = { key: string; title: string; late: string } & ({ of: "messages"; groups: readonly ChatFinds[] } | { of: "files"; groups: readonly FileFinds[] });

export type SearchRow =
  | { is: "head"; key: string; text: string }
  /** `last`: when what was found in it was last said. */
  | { is: "chat"; key: string; chat: string; last: number }
  | { is: "said"; key: string; hit: SearchHit; last: number }
  /** Shows the rest of what was found in that chat. */
  | { is: "rest"; key: string; group: string }
  /** Shows all of a kind. */
  | { is: "all"; key: string; of: Section["of"] }
  | { is: "file"; key: string; file: FileFinds }
  | { is: "line"; key: string; file: FileFinds; line: LineMatch };

/** With both kinds in sight, each shows a part of what it has: so both are. */
const PART = { groups: 4, lines: 3 };
/** Of a chat, until it is asked for the rest. */
const SAID = 5;

/** The hits of a page by chat, the chat where it was said last first. `known`: the chats there are to go to; what is in another is left out. */
export function byChat(hits: readonly SearchHit[], known: (chat: string) => boolean, page: string): ChatFinds[] {
  const chats = new Map<string, SearchHit[]>();
  for (const hit of hits.toSorted((a, b) => b.at - a.at)) {
    if (!known(hit.sessionId)) continue;
    const held = chats.get(hit.sessionId);
    if (held) held.push(hit);
    else chats.set(hit.sessionId, [hit]);
  }
  return [...chats].map(([chat, found]) => ({ key: `${page} ${chat}`, chat, hits: found }));
}

const folderOf = (relative: string) => relative.slice(0, Math.max(0, relative.lastIndexOf("/")));

/** Files by their name, and those that say it: one that is both is there once. */
export function byFile(envId: string, named: readonly Pick<ProjectFile, "path" | "relative">[], said: readonly { path: string; relative: string; lines: readonly LineMatch[] }[], page: string): FileFinds[] {
  const lines = new Map(said.map((file) => [file.path, file.lines]));
  const names = new Set(named.map(({ path }) => path));
  const one = (path: string, relative: string) => ({ key: `${page} ${envId}:${path}`, envId, path, folder: folderOf(relative), lines: lines.get(path) ?? [] });
  return [...named.map(({ path, relative }) => one(path, relative)), ...said.filter(({ path }) => !names.has(path)).map(({ path, relative }) => one(path, relative))];
}

/** Puts what came at the end of all there is, so nothing that is read moves: under the last ones of its kind, or in a section of its own. */
export function withMore(sections: readonly Section[], more: Section): Section[] {
  if (more.groups.length === 0) return [...sections];
  const last = sections.at(-1);
  if (last?.of === more.of) return [...sections.slice(0, -1), { ...last, groups: [...last.groups, ...more.groups] } as Section];
  return [...sections, sections.some(({ of }) => of === more.of) ? { ...more, title: more.late } : more];
}

export const kindsIn = (sections: readonly Section[]): Section["of"][] => (["messages", "files"] as const).filter((of) => sections.some((section) => section.of === of));

/** The rows of the page. `open`: the chats that show all that was found in them. */
export function rowsIn(sections: readonly Section[], kind: Kind, open: Readonly<Record<string, true>>, parted = kindsIn(sections).length > 1): SearchRow[] {
  const rows: SearchRow[] = [];
  const both = kind === "all" && parted;
  for (const [at, section] of sections.entries()) {
    if (kind !== "all" && section.of !== kind) continue;
    // Over one kind alone there is no title, and none is put there later: what comes under it says what it is.
    if (both || (kind === "all" && at > 0)) rows.push({ is: "head", key: `head ${section.key}`, text: section.title });
    const most = both ? PART : { groups: Infinity, lines: Infinity };
    let cut = section.groups.length > most.groups;
    if (section.of === "messages")
      for (const { key, chat, hits } of section.groups.slice(0, most.groups)) {
        const last = hits[0]!.at;
        rows.push({ is: "chat", key, chat, last });
        const shown = both ? most.lines : open[key] ? Infinity : SAID;
        for (const hit of hits.slice(0, shown)) rows.push({ is: "said", key: `${key}:${hit.pos}`, hit, last });
        if (hits.length > shown && !both) rows.push({ is: "rest", key: `rest ${key}`, group: key });
        cut ||= hits.length > shown;
      }
    else
      for (const file of section.groups.slice(0, most.groups)) {
        rows.push({ is: "file", key: file.key, file });
        for (const line of file.lines.slice(0, most.lines)) rows.push({ is: "line", key: `${file.key}:${line.line}`, file, line });
        cut ||= file.lines.length > most.lines;
      }
    if (both && cut) rows.push({ is: "all", key: `all ${section.key}`, of: section.of });
  }
  return rows;
}

/** A file that was found only by its name. */
export const isBare = (row: SearchRow) => row.is === "file" && row.file.lines.length === 0;

/** The row Enter opens before the arrows say another: the first thing that was found, and not the chat it is in. */
export const firstOf = (rows: readonly SearchRow[]): number => {
  const first = rows.findIndex(({ is }) => is !== "head");
  return rows[first]?.is === "chat" ? first + 1 : first;
};
