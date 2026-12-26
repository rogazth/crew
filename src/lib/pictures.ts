import { fileOf } from "./paths";

/** What a chat shows of one: whole, and cut to a tile, which a very long one has to fill with its short side. */
const WHOLE = { width: 616, height: 240 };
const TILE = { width: 132, height: 88 };
/** But no side of it is longer than this. */
const LONGEST = 1000;

/** How small a picture is made, from its own size. `density`: how many of the screen's points there are in one of the page's. `most`: one of lines can be drawn larger. */
export function smallScale({ width, height }: { width: number; height: number }, density: number, most = 1): number {
  const whole = Math.min(WHOLE.width / width, WHOLE.height / height);
  const tile = Math.min(Math.max(TILE.width / width, TILE.height / height), LONGEST / Math.max(width, height));
  return Math.min(most, density * Math.max(whole, tile));
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

export const PICTURE_TYPES = Object.keys(TYPES);

/** What kind of picture a file is, by its name; null for one that is none. */
export const pictureType = (path: string): string | null => TYPES[/\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ""] ?? null;

const SCHEME = /^[a-z][a-z\d+.-]*:/i;

/** An address may have its spaces and accents escaped; a name with a bare % is as it is. */
export function unescaped(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Without the `.` and `..` in it. */
export function straight(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** Whether what an agent wrote as a picture is a file of its machine. One of the web is not: nothing is asked of it. */
export function isFileHref(href: string): boolean {
  if (/^file:\/\/(?:localhost)?\//i.test(href)) return pictureType(href) !== null;
  return !SCHEME.test(href) && pictureType(href) !== null;
}

/** Where that file is: its whole path, from the folder the chat works in and the machine's home. Null while one that is needed is not known. */
export function picturePath(href: string, { cwd, home }: { cwd: string | null; home: string | null }): string | null {
  if (!isFileHref(href)) return null;
  const path = unescaped(href.replace(/^file:\/\/(?:localhost)?/i, ""));
  if (path.startsWith("/")) return straight(path);
  if (path.startsWith("~/")) return home && straight(home + path.slice(1));
  return cwd && straight(`${cwd}/${path}`);
}

/** What a picture is called: what the agent says it shows, or its file. */
export const pictureName = (words: string, path: string): string => words.trim() || fileOf(path);

/** Several pictures written together, by lines. How many there are says it, and not their shapes, which are not known until they come. */
export function inLines<T>(pictures: readonly T[]): T[][] {
  const many = pictures.length === 4 ? 2 : 3;
  return Array.from({ length: Math.ceil(pictures.length / many) }, (_, at) => pictures.slice(at * many, (at + 1) * many));
}
