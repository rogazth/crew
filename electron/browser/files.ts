import { randomBytes } from "node:crypto";
import { statSync, watch, type FSWatcher } from "node:fs";
import { realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  shell,
  type CustomScheme,
  type Session,
  type WebContents,
} from "electron";
import { FILE_CHANNELS, FILE_SCHEME, opensAsProgram, type ImageMenuOutcome, type ImageMenuRequest } from "../../src/lib/browser/files";
import { byteRange, servedPath, urlFor, within } from "./serve";

/** A folder whose files live on another machine's `GET /fs`. */
type RemoteRoot = { origin: string; token: string };

/**
 * Each folder a preview was opened from, by the host its URLs carry, with the
 * machine that has it when that is not this Mac. The host is random per run,
 * so no page can guess its way into another folder.
 */
const roots = new Map<string, { root: string; remote?: RemoteRoot }>();
const hosts = new Map<string, string>();

/** How main reaches a machine's daemon, by its id; remotes.ts knows the tokens. */
let resolveRemote: (envId: string) => Promise<RemoteRoot | null> = async () => null;

export function setRemoteResolver(resolve: (envId: string) => Promise<RemoteRoot | null>): void {
  resolveRemote = resolve;
}

/**
 * Before the app is ready: a standard, secure scheme gets relative URLs, fetch
 * and storage like https. Electron takes one call, so the app's other schemes come along.
 */
export function registerFileScheme(others: CustomScheme[] = []): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: FILE_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
    ...others,
  ]);
}

/** The same folder on two machines is two roots, each with its own host. */
function hostOf(root: string, remote?: RemoteRoot): string {
  const key = remote ? `${remote.origin}|${root}` : root;
  let host = hosts.get(key);
  if (!host) {
    host = randomBytes(8).toString("hex");
    hosts.set(key, host);
  }
  // Set on every ask: a machine paired again keeps its address and has a new token.
  roots.set(host, remote ? { root, remote } : { root });
  return host;
}

/**
 * The URL a file previews at, its links resolving against `root`. A file in
 * a hidden folder, which the scheme never serves, gets its own folder as root.
 */
function fileUrl(root: string, file: string, remote?: RemoteRoot): string | null {
  if (!path.isAbsolute(root) || !path.isAbsolute(file)) return null;
  const relative = path.relative(root, file);
  const hidden = relative.split(path.sep).some((segment) => segment.startsWith("."));
  const base = hidden ? path.dirname(file) : root;
  return urlFor(hostOf(base, remote), base, file);
}

/** The file a preview URL names, before symlinks are followed. */
function fileOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    const entry = parsed.protocol === `${FILE_SCHEME}:` ? roots.get(parsed.host) : undefined;
    return entry && !entry.remote ? servedPath(entry.root, parsed.pathname) : null;
  } catch {
    return null;
  }
}

const notFound = () => new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });

async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { root, remote } = roots.get(url.host) ?? {};
  const lexical = root ? servedPath(root, url.pathname) : null;
  if (!root || !lexical) return notFound();
  if (remote) return proxyRemote(remote, root, url.pathname, request);
  try {
    let target = lexical;
    if ((await stat(target)).isDirectory()) target = path.join(target, "index.html");
    // A symlink inside the worktree must not lead a page out of it.
    const [realRoot, real] = await Promise.all([realpath(root), realpath(target)]);
    if (!within(realRoot, real)) return notFound();
    const info = await stat(real);
    if (!info.isFile()) return notFound();
    return await serveLocal(pathToFileURL(real).href, info.size, request.headers.get("range"));
  } catch {
    return notFound();
  }
}

/**
 * Chromium's file loader cuts a range but still calls it a plain 200, and a
 * video takes that for a stream it cannot seek: the headers are said here.
 */
async function serveLocal(file: string, size: number, range: string | null): Promise<Response> {
  if (!range) return withHeaders(await net.fetch(file), 200, { "accept-ranges": "bytes" });
  const bytes = byteRange(range, size);
  if (!bytes) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  const { start, end } = bytes;
  const part = await net.fetch(file, { headers: { range: `bytes=${start}-${end}` } });
  return withHeaders(part, 206, {
    "accept-ranges": "bytes",
    "content-length": String(end - start + 1),
    "content-range": `bytes ${start}-${end}/${size}`,
  });
}

function withHeaders(response: Response, status: number, extra: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(response.body, { status, headers });
}

async function proxyRemote(remote: RemoteRoot, root: string, pathname: string, request: Request): Promise<Response> {
  const target = new URL("/fs", remote.origin);
  target.searchParams.set("root", root);
  target.searchParams.set("path", pathname);
  const headers = new Headers({ authorization: `Bearer ${remote.token}` });
  const range = request.headers.get("range");
  if (range) headers.set("range", range);
  const method = request.method === "HEAD" ? "HEAD" : "GET";
  try {
    return await net.fetch(target.href, { method, headers });
  } catch {
    return notFound();
  }
}

const served = new WeakSet<Session>();

/**
 * Makes a session answer the scheme: the previews', and the window's for its
 * image viewer. Never a workspace's pages': a web page cannot reach a file.
 */
export function serveFiles(ses: Session): void {
  if (served.has(ses)) return;
  served.add(ses);
  ses.protocol.handle(FILE_SCHEME, serve);
}

/**
 * Reloads a preview when its file changes on disk, so a report an agent
 * rewrites shows its new version. The folder is watched, not the file: an
 * editor or a script that saves by renaming a new file over it leaves a
 * watch on the old one blind.
 */
function remoteFile(url: string): { remote: RemoteRoot; root: string; pathname: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== `${FILE_SCHEME}:`) return null;
    const { root, remote } = roots.get(parsed.host) ?? {};
    if (!root || !remote || !servedPath(root, parsed.pathname)) return null;
    return { remote, root, pathname: parsed.pathname };
  } catch {
    return null;
  }
}

/** The remote file has no local watch. A changed length is a new save. */
function pollRemote(guest: WebContents, file: { remote: RemoteRoot; root: string; pathname: string }): ReturnType<typeof setInterval> {
  const target = new URL("/fs", file.remote.origin);
  target.searchParams.set("root", file.root);
  target.searchParams.set("path", file.pathname);
  let last = "";
  return setInterval(() => {
    void net
      .fetch(target.href, { method: "HEAD", headers: { authorization: `Bearer ${file.remote.token}` } })
      .then((response) => {
        const length = response.headers.get("content-length") ?? "";
        if (last && length && length !== last && !guest.isDestroyed()) guest.reload();
        if (length) last = length;
      })
      .catch(() => {});
  }, 1000);
}

export function followFile(guest: WebContents): void {
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearTimeout(timer);
    if (poll) clearInterval(poll);
    poll = undefined;
    watcher?.close();
    watcher = null;
  };
  guest.on("did-navigate", (_event, url) => {
    stop();
    const remote = remoteFile(url);
    if (remote) {
      poll = pollRemote(guest, remote);
      return;
    }
    const file = fileOf(url);
    if (!file) return;
    try {
      if (!statSync(file).isFile()) return;
      const name = path.basename(file);
      watcher = watch(path.dirname(file), (_kind, changed) => {
        if (changed !== null && changed !== name) return;
        // One save can land as several events; the page reloads once they settle.
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!guest.isDestroyed()) guest.reload();
        }, 150);
      });
      watcher.on("error", stop);
    } catch {
      stop();
    }
  });
  guest.once("destroyed", stop);
}

/** The renderer's name for this Mac (src/lib/client/route.ts). */
const LOCAL_ENV = "local";

const absolute = (value: unknown): value is string => typeof value === "string" && path.isAbsolute(value);

export function registerFileIpc(): void {
  // `envId` names the machine the file is on; this Mac when it is absent or "local".
  ipcMain.handle(FILE_CHANNELS.url, async (_event, root: unknown, file: unknown, envId: unknown) => {
    if (!absolute(root) || !absolute(file)) return null;
    if (typeof envId !== "string" || !envId || envId === LOCAL_ENV) return fileUrl(root, file);
    const remote = await resolveRemote(envId);
    return remote ? fileUrl(root, file, remote) : null;
  });
  ipcMain.handle(FILE_CHANNELS.reveal, (_event, file: unknown) => {
    if (absolute(file)) shell.showItemInFolder(file);
  });
  // Resolves to macOS's complaint, or "" once the file is open. A program is never run from here, whoever
  // attached it: its folder opens with it selected, and the window says why.
  ipcMain.handle(FILE_CHANNELS.openExternal, (_event, file: unknown) => {
    if (!absolute(file)) return "Not a file";
    if (!opensAsProgram(file)) return shell.openPath(file);
    shell.showItemInFolder(file);
    return "Crew doesn't open apps or scripts. It's selected in its folder instead.";
  });
  ipcMain.handle(FILE_CHANNELS.imageMenu, (event, request: unknown) => {
    const image = imageRequest(request);
    return image ? popImageMenu(event.sender, image) : null;
  });
  // A send, not a handle: the drag has to start while the mouse is still down.
  ipcMain.on(FILE_CHANNELS.drag, (event, file: unknown) => {
    if (!absolute(file)) return;
    void app.getFileIcon(file).then((icon) => event.sender.startDrag({ file, icon }));
  });
}

/** What the window sent, if it is an image to act on: a `data:` image, a plain name to save it under, a point. */
function imageRequest(value: unknown): ImageMenuRequest | null {
  if (!value || typeof value !== "object") return null;
  const { src, name, x, y } = value as Record<string, unknown>;
  if (typeof src !== "string" || !/^data:image\/[\w.+-]+;base64,/.test(src)) return null;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const base = typeof name === "string" ? path.basename(name) : "";
  return { src, name: base && base !== "." && base !== ".." ? base : "image.png", x, y };
}

function saveFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOSPC") return "There isn't enough space on the disk.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "You don't have permission to save there.";
  return "Try saving it somewhere else.";
}

/**
 * macOS's own menu at the pointer, for an image the viewer shows. Copy puts
 * the picture itself on the clipboard; Save asks where and writes its bytes.
 * Resolves to what was done, once it is.
 */
function popImageMenu(contents: WebContents, image: ImageMenuRequest): Promise<ImageMenuOutcome> {
  const window = BrowserWindow.fromWebContents(contents) ?? undefined;
  const bytes = () => Buffer.from(image.src.slice(image.src.indexOf(",") + 1), "base64");
  return new Promise((resolve) => {
    let picked = false;
    const copy = async () => {
      picked = true;
      // PNG and JPEG are read here, and go as a PNG; anything else is copied as the window draws it.
      const native = nativeImage.createFromDataURL(image.src);
      if (native.isEmpty()) contents.copyImageAt(Math.round(image.x), Math.round(image.y));
      else await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(native.toPNG())], { type: "image/png" }) })]);
      resolve("copied");
    };
    const copyFailed = (error: unknown) => {
      console.warn("Could not copy an image", error);
      resolve("failed");
    };
    const save = async () => {
      picked = true;
      const options = { defaultPath: path.join(app.getPath("downloads"), image.name) };
      const { canceled, filePath } = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      if (canceled || !filePath) return resolve(null);
      try {
        await writeFile(filePath, bytes());
      } catch (error) {
        // Without a word it would look like a cancel, and the image would seem saved.
        const failed = { type: "error" as const, message: "Couldn't save the image", detail: saveFailure(error) };
        await (window ? dialog.showMessageBox(window, failed) : dialog.showMessageBox(failed));
        return resolve(null);
      }
      resolve("saved");
    };
    Menu.buildFromTemplate([
      { label: "Copy Image", click: () => void copy().catch(copyFailed) },
      { label: "Save Image As", click: () => void save() },
    ]).popup({
      ...(window ? { window } : {}),
      x: Math.round(image.x),
      y: Math.round(image.y),
      // Closed with nothing picked: the click, when there is one, comes first.
      callback: () => setTimeout(() => !picked && resolve(null), 150),
    });
  });
}
