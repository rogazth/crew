/**
 * Files shown as pages: what the window and main agree on. A file previews
 * through its own scheme, in its own session, never through `file:`: the
 * scheme serves only what lies inside the folder it was opened from, and the
 * session holds none of the workspace pages' sign-ins. Imported by both sides,
 * so it stays free of DOM and Electron.
 */

export const FILE_SCHEME = "crew-file";

/** In memory: a preview keeps nothing once the app quits. */
export const FILES_PARTITION = "crew-files";

export const FILE_CHANNELS = {
  /** window → main: the URL that serves a file, under the folder it resolves against. */
  url: "files:url",
  reveal: "files:reveal",
  /** Opens the file in the app macOS picks for it. */
  openExternal: "files:open-external",
  /** window → main, during a dragstart: hands the file to macOS to drop in Finder, Slack, Mail. */
  drag: "files:drag",
  /** window → main: macOS's own menu for an image the viewer shows, at the pointer. */
  imageMenu: "files:image-menu",
} as const;

/**
 * Files that run when opened rather than show: an app, a script, an
 * installer. "Open in Default App" never opens them, whoever attached them;
 * the folder they are in opens instead.
 */
const PROGRAM = new Set([
  "app", "command", "tool", "sh", "bash", "zsh", "fish", "csh", "ksh", "py", "pyw", "rb", "pl", "php", "js", "mjs", "cjs",
  "jar", "pkg", "mpkg", "dmg", "scpt", "scptd", "applescript", "workflow", "terminal", "action", "prefpane", "kext",
  "exe", "msi", "msix", "appx", "bat", "cmd", "com", "ps1", "psm1", "vbs", "vbe", "wsf", "wsh", "hta", "scr", "cpl", "lnk", "url", "reg",
  "desktop", "appimage", "run", "deb", "rpm", "bin", "out", "elf",
]);

export function opensAsProgram(path: string): boolean {
  return PROGRAM.has(extension(path.replace(/\/+$/, "")));
}

/** The image a right click landed on: its bytes as a `data:` URL, the name to save it under, where the pointer is. */
export type ImageMenuRequest = { src: string; name: string; x: number; y: number };
/** What the person picked from it, once done: nothing when the menu closed or the save was cancelled. */
export type ImageMenuOutcome = "copied" | "saved" | "failed" | null;

/**
 * Where a file opens. `browser`: a page tab, Chromium's own viewer, with
 * nothing to edit (a PDF, a video); `image`: the app's viewer; `text`: the
 * editor, whose page files have a button to render them in a page tab.
 */
export type FileView = "browser" | "image" | "text";

/** Source a page tab can render: the editor offers to open it there. */
const PAGE = new Set(["html", "htm", "svg"]);
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"]);
const BROWSER = new Set([
  "pdf",
  "mp4",
  "webm",
  "mov",
  "m4v",
  "mp3",
  "wav",
  "ogg",
  "m4a",
  "flac",
]);

function extension(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function fileView(name: string): FileView {
  const ext = extension(name);
  if (IMAGE.has(ext)) return "image";
  if (BROWSER.has(ext)) return "browser";
  return "text";
}

/** An HTML or SVG file, which the editor can hand to a page tab to render. */
export function rendersAsPage(name: string): boolean {
  return PAGE.has(extension(name));
}

/**
 * The folder a file's relative links resolve against: the worktree it was
 * opened from, or its own folder for a file outside one.
 */
export function previewRoot(path: string, relative: string): string {
  if (!relative.startsWith("/") && path.endsWith(`/${relative}`)) return path.slice(0, -relative.length - 1);
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

/** Whether a URL is one the scheme serves. */
export function isFileUrl(url: string): boolean {
  try {
    return new URL(url).protocol === `${FILE_SCHEME}:`;
  } catch {
    return false;
  }
}

/** The folder on disk a preview host serves: `crew-file://<host>/a/b.html` is `<root>/a/b.html`. */
export type ServedRoot = { host: string; root: string };

/** Read off the URL a file was opened at, which names that file under its root. */
export function servedRoot(src: string, path: string): ServedRoot | null {
  const url = parseFileUrl(src);
  const relative = url ? decodePath(url.pathname) : null;
  if (!url || !relative || !path.endsWith(relative)) return null;
  return { host: url.host, root: path.slice(0, -relative.length) };
}

/**
 * What the address bar shows for a preview: the `file:` URL Chrome would show
 * for the same file. The preview's own URL changes host every run, so it is
 * nothing to copy; this one pastes back into Crew or into any browser.
 */
export function fileAddress(url: string, served: ServedRoot | null): string | null {
  const parsed = parseFileUrl(url);
  const relative = parsed ? decodePath(parsed.pathname) : null;
  if (!parsed || !served || parsed.host !== served.host || !relative) return null;
  const encoded = `${served.root}${relative}`.split("/").map(encodeURIComponent).join("/");
  return `file://${encoded}${parsed.search}${parsed.hash}`;
}

function parseFileUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${FILE_SCHEME}:` ? parsed : null;
  } catch {
    return null;
  }
}

function decodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}
