import { PICTURE_TYPES, pictureType } from "./pictures";
import type { LibraryFile } from "./protocol";

/** What a file is, for how it is shown: `text` reads as a page, `table` as rows, and `code` as it is. Nothing of the `other`s can be shown. */
export type FileKind = "picture" | "text" | "table" | "code" | "other";

const KINDS: Record<string, FileKind> = {
  ...Object.fromEntries(["md", "markdown", "txt"].map((ext) => [ext, "text"])),
  ...Object.fromEntries(["csv", "tsv"].map((ext) => [ext, "table"])),
  ...Object.fromEntries("html htm css js mjs ts tsx jsx json yml yaml toml xml py rs go rb sh sql java kt swift c h cpp ini log diff patch".split(" ").map((ext) => [ext, "code"])),
};

/** A name and what comes after its last dot, with the dot: a long one is cut before it. */
export function nameParts(name: string): [stem: string, ext: string] {
  const at = name.lastIndexOf(".");
  return at > 0 && name.length - at <= 6 ? [name.slice(0, at), name.slice(at)] : [name, ""];
}

/** How many lines a small drawing of a file has. */
export const HEAD_LINES = 14;

/** Whatever its length: it is only for drawing that a long one is not cut. */
export const extOf = (name: string): string => {
  const at = name.lastIndexOf(".");
  return at > 0 ? name.slice(at + 1).toLowerCase() : "";
};
export const kindOf = (name: string): FileKind => (pictureType(name) ? "picture" : (KINDS[extOf(name)] ?? "other"));

/** What the files are narrowed to. */
export const SORTS = { all: "All", pictures: "Pictures", documents: "Docs", other: "Other" } as const;
export type Sort = keyof typeof SORTS;

const PAPERS = new Set(["pdf", "doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "epub", "pages", "numbers", "key"]);

export function sortOf(name: string): Exclude<Sort, "all"> {
  const kind = kindOf(name);
  if (kind === "picture") return "pictures";
  return kind === "text" || kind === "table" || PAPERS.has(extOf(name)) ? "documents" : "other";
}

/** The types that make one of them up, to ask a machine for it: these, or all but these. */
export function typesOf(sort: Sort): { only?: string[]; except?: string[] } {
  if (sort === "all") return {};
  const documents = [...Object.keys(KINDS).filter((ext) => sortOf(`.x.${ext}`) === "documents"), ...PAPERS];
  if (sort === "other") return { except: [...PICTURE_TYPES, ...documents] };
  return { only: sort === "pictures" ? PICTURE_TYPES : documents };
}

/** The ones there is something in, when that parts them at all. */
export function sortsIn(files: readonly { name: string }[]): Sort[] {
  const there = new Set(files.map(({ name }) => sortOf(name)));
  return there.size > 1 ? (Object.keys(SORTS) as Sort[]).filter((sort) => sort === "all" || there.has(sort)) : [];
}

const DAY_MS = 86_400_000;
const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** "Today", "Yesterday", "This week", "Earlier this month", and then its month. */
function whenOf(at: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  const [day, today] = [new Date(at), new Date(now)];
  if (day.getMonth() === today.getMonth() && day.getFullYear() === today.getFullYear()) return "Earlier this month";
  return day.toLocaleDateString("en-US", { month: "long", ...(day.getFullYear() !== today.getFullYear() && { year: "numeric" }) });
}

/** The files by when they came, the last first. */
export function shelvesOf<File extends Pick<LibraryFile, "sentAt">>(files: readonly File[], now = Date.now()): { when: string; files: File[] }[] {
  const shelves = new Map<string, File[]>();
  for (const file of files.toSorted((a, b) => b.sentAt - a.sentAt)) {
    const when = whenOf(file.sentAt, now);
    shelves.set(when, [...(shelves.get(when) ?? []), file]);
  }
  return [...shelves].map(([when, all]) => ({ when, files: all }));
}

/** The cells of a table's text, with the commas a quoted one has. `most`: only so many rows. */
export function rowsOf(text: string, most = Infinity): string[][] {
  const by = (text.split("\n", 1)[0] ?? "").includes("\t") ? "\t" : text.split("\n", 1)[0]!.split(";").length > text.split("\n", 1)[0]!.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let [row, cell, quoted] = [[] as string[], "", false];
  const end = () => {
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
    [row, cell] = [[], ""];
  };
  for (let at = 0; at < text.length && rows.length < most; at++) {
    const letter = text[at]!;
    if (quoted && letter === '"' && text[at + 1] === '"') cell += text[++at]!;
    else if (letter === '"') quoted = !quoted;
    else if (quoted) cell += letter;
    else if (letter === by) {
      row.push(cell.trim());
      cell = "";
    } else if (letter === "\n") end();
    else cell += letter;
  }
  if ((cell || row.length > 0) && rows.length < most) end();
  return rows;
}

const NUMBER = /^[-+]?[$€£]?[\d.,\s]*\d[\d.,]*\s?[%€$£]?$/;
/** Which columns of a table are numbers, under their names: they are read from the right. */
export const numbersIn = ([head = [], ...rows]: readonly string[][]): boolean[] => head.map((_, at) => rows.some((row) => row[at]) && rows.every((row) => !row[at] || NUMBER.test(row[at])));

/** The first lines of a page, for a small drawing of it: which are titles, and none of the marks. */
export function linesOf(text: string, most = HEAD_LINES): { title: boolean; text: string }[] {
  return text
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .split("\n")
    .filter((line) => line.trim() && !/^\s*(?:[-*_]\s*){3,}$|^\s*```|^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line))
    .slice(0, most)
    .map((line) => ({
      title: /^#{1,6}\s/.test(line),
      text: line
        .replace(/^#{1,6}\s+|^\s*>\s?/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|`|\*)/g, "")
        .replace(/^\s*[-*+]\s+(?:\[.\]\s+)?/, "• ")
        .replace(/^\||\|$/g, "")
        .replaceAll("|", "  "),
    }));
}
