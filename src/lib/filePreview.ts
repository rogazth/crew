import { extensionOf } from "./attachments";

/**
 * How the viewer shows a file. `pdf` and `docx` are drawn from their bytes;
 * `markdown`, `table` and `text` are read as UTF-8, and a file that turns out
 * not to be text falls back; `none` is a kind nothing here draws.
 */
export type PreviewKind = "pdf" | "docx" | "markdown" | "table" | "text" | "none";

/** Formats known not to be text: no use reading them to find out. */
const OPAQUE = new Set([
  "doc", "xls", "xlsx", "xlsm", "ppt", "pptx", "key", "pages", "numbers", "odt", "ods", "odp", "rtf",
  "zip", "gz", "tgz", "tar", "rar", "7z", "dmg", "pkg", "exe", "dll", "so", "dylib", "bin", "iso",
  "mp3", "wav", "ogg", "m4a", "flac", "aac", "mp4", "mov", "webm", "m4v", "avi", "mkv",
  "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "heic", "tiff", "psd", "ai", "sketch", "fig",
  "ttf", "otf", "woff", "woff2", "sqlite", "db", "wasm", "class", "jar", "o", "a",
]);

export function previewKind(name: string): PreviewKind {
  const ext = extensionOf(name);
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "csv" || ext === "tsv") return "table";
  if (OPAQUE.has(ext)) return "none";
  return "text";
}

/** Base64, as the daemon hands it over or a `data:` URL carries it, as bytes. */
export function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The bytes as text, or null when they are not. UTF-8 first; failing that,
 * Windows-1252, which is what Excel's CSV and Notepad's TXT are on Windows,
 * unless control bytes say it isn't text at all. A NUL is never text.
 */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    let control = 0;
    for (const byte of bytes) if (byte < 9 || (byte > 13 && byte < 32)) control++;
    return control > bytes.length / 100 ? null : new TextDecoder("windows-1252").decode(bytes);
  }
}

/** What separates a table's cells: a tab for a TSV; otherwise whichever of `,` `;` or a tab its first line has most of. Excel in Spanish writes `;`. */
export function separatorOf(text: string, name: string): string {
  if (extensionOf(name) === "tsv") return "\t";
  const first = (text.split(/\r?\n/, 1)[0] ?? "").replace(/"(?:[^"]|"")*"/g, "");
  const count = (char: string) => first.split(char).length - 1;
  const best = [",", ";", "\t"].reduce((a, b) => (count(b) > count(a) ? b : a));
  return best;
}

/** Hands the bytes to the window's download, which asks where to save them. */
export function downloadBytes(bytes: BlobPart, name: string, type = ""): void {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A CSV or TSV as rows of cells: quotes hold commas, newlines and doubled quotes. Stops at `limit` rows. */
export function parseTable(text: string, separator: string, limit: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= limit) return rows;
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** What this machine's file manager is called, for "Show in …". */
export function fileManagerName(): string {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  if (/Mac/i.test(platform)) return "Finder";
  if (/Win/i.test(platform)) return "File Explorer";
  return "Files";
}

/** The same words wherever a file Crew can't show offers its two ways out: the file tab's notice and the viewer's. */
export const OPEN_IN_DEFAULT_APP = "Open in Default App";
export function showInFiles(): string {
  return `Show in ${fileManagerName()}`;
}
