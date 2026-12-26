import { randomUUID } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, Notification, shell, type DownloadItem, type WebContents } from "electron";
import { plainName, runsWhenOpened } from "./file-names";
import { CHANNELS, type DownloadAction, type DownloadInfo, type DownloadState } from "../../src/lib/browser/bridge";

/**
 * Every download a page starts, reported to the window that shows the page:
 * where it is, how far along, and what it was saved as. Each one asks where
 * to go, starting in ~/Downloads under a name nothing there has.
 */

/** How often one download reports its progress, at most. */
const PROGRESS_MS = 250;
/** Finished downloads kept for the window's list, oldest dropped first. */
const KEPT = 100;

type Entry = { host: WebContents; info: DownloadInfo; item: DownloadItem | null; isAgents: boolean; /** Where one waits for the person, until they keep it. */ held?: string | undefined };

const entries = new Map<string, Entry>();

/** `name` in `dir`, or "name (1).ext" and up when it is taken. */
export function uniquePath(dir: string, name: string, exists: (file: string) => boolean = existsSync): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let n = 1; exists(candidate); n++) candidate = path.join(dir, `${stem} (${n})${ext}`);
  return candidate;
}

/** What a download item says about itself, in the window's terms. */
export function stateOf(item: Pick<DownloadItem, "getState" | "isPaused">): DownloadState {
  const state = item.getState();
  if (state === "progressing" && item.isPaused()) return "paused";
  return state;
}

function send(entry: Entry): void {
  if (!entry.host.isDestroyed()) entry.host.send(CHANNELS.downloads, entry.info);
}

function refresh(entry: Entry, item: DownloadItem): void {
  const received = { received: item.getReceivedBytes(), total: item.getTotalBytes() };
  if (entry.held) {
    const state = stateOf(item);
    entry.info = { ...entry.info, ...received, state: state === "cancelled" || state === "interrupted" ? state : "held" };
    return;
  }
  const saved = item.getSavePath();
  entry.info = {
    ...entry.info,
    ...received,
    path: saved,
    filename: saved ? path.basename(saved) : entry.info.filename,
    state: stateOf(item),
  };
}

function prune(): void {
  if (entries.size <= KEPT) return;
  for (const [id, entry] of entries) {
    if (entries.size <= KEPT) return;
    if (entry.item === null) entries.delete(id);
  }
}

/** Where a download's page is shown: the window, and the page it counts against. */
export type DownloadOwner = { host: WebContents; pageId: number | null };

/**
 * Takes over one download: asks where it goes, then reports it to `owner`
 * until it ends. A download no window's page started still lands on disk;
 * it just shows in no list. One an agent's page sends asks nothing: it goes
 * where the others start, and is on the page's list like them. A program does
 * not: it is in none of the person's folders until they keep it.
 */
export function trackDownload(item: DownloadItem, owner: DownloadOwner | null, isAgents = false): void {
  const name = plainName(item.getFilename());
  const place = uniquePath(app.getPath("downloads"), name);
  const held = isAgents && runsWhenOpened(name) ? path.join(heldFolder(), randomUUID()) : undefined;
  // Electron shows the save dialog itself when no path is set before this handler returns.
  if (isAgents) item.setSavePath(held ?? place);
  else item.setSaveDialogOptions({ defaultPath: place });
  if (!owner) return;

  const entry: Entry = {
    host: owner.host,
    item,
    isAgents,
    held,
    info: {
      id: randomUUID(),
      webContentsId: owner.pageId,
      filename: name,
      url: item.getURL(),
      path: "",
      received: 0,
      total: item.getTotalBytes(),
      state: held ? "held" : "progressing",
      startedAt: Date.now(),
    },
  };
  entries.set(entry.info.id, entry);
  prune();
  send(entry);

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  item.on("updated", () => {
    const wait = PROGRESS_MS - (Date.now() - last);
    if (timer) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        last = Date.now();
        if (entry.item !== item) return;
        refresh(entry, item);
        send(entry);
      },
      Math.max(0, wait),
    );
  });
  item.once("done", (_event, state) => {
    clearTimeout(timer);
    refresh(entry, item);
    entry.item = null;
    if (entry.held && state !== "completed") letGoOf(entry);
    send(entry);
    if (state === "completed" && !entry.held) announce(entry);
  });
}

let cleared = false;
/** What waits for the person. Nobody keeps what an earlier run left there. */
function heldFolder(): string {
  const folder = path.join(app.getPath("userData"), "tmp", "held");
  if (!cleared) rmSync(folder, { recursive: true, force: true });
  cleared = true;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

function letGoOf(entry: Entry): void {
  if (entry.held) rmSync(entry.held, { force: true });
  entry.held = undefined;
}

/** The person keeps one: it goes where the others are. */
function keep(entry: Entry): string {
  if (!entry.held || entry.item) return "It is still coming.";
  const place = uniquePath(app.getPath("downloads"), entry.info.filename);
  try {
    mkdirSync(path.dirname(place), { recursive: true });
    // Copied: the two may be on different disks.
    copyFileSync(entry.held, place, constants.COPYFILE_EXCL);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  letGoOf(entry);
  entry.info = { ...entry.info, path: place, filename: path.basename(place), state: "completed" };
  send(entry);
  return "";
}

/** A finished download says so on the desktop only while the person is looking elsewhere. */
function announce(entry: Entry): void {
  const win = entry.host.isDestroyed() ? null : BrowserWindow.fromWebContents(entry.host);
  if (win?.isFocused() || !Notification.isSupported()) return;
  const file = entry.info.path;
  const note = new Notification({ title: "Download complete", body: entry.info.filename });
  note.on("click", () => shell.showItemInFolder(file));
  note.show();
}

/** Only the window a download was reported to can act on it. */
export async function downloadAction(sender: WebContents, id: unknown, action: unknown): Promise<string> {
  if (typeof id !== "string") return "";
  const entry = entries.get(id);
  if (!entry || entry.host !== sender) return "";
  const { item, info } = entry;
  switch (action as DownloadAction) {
    case "cancel":
      if (item) item.cancel();
      else if (entry.held) {
        letGoOf(entry);
        entry.info = { ...info, state: "cancelled" };
        send(entry);
      }
      return "";
    case "keep":
      return keep(entry);
    case "resume":
      if (item?.canResume()) item.resume();
      return "";
    case "open":
      if (info.state !== "completed" || !existsSync(info.path)) return "The file is no longer there.";
      return shell.openPath(info.path);
    case "reveal":
      if (!info.path || !existsSync(info.path)) return "The file is no longer there.";
      shell.showItemInFolder(info.path);
      return "";
    default:
      return "";
  }
}

/** The agent of a page was stopped: what it was still downloading there goes with it. */
export function cancelAgents(pageId: number): void {
  for (const { item, info, isAgents } of entries.values()) if (isAgents && info.webContentsId === pageId) item?.cancel();
}

/** A closed window's downloads keep going; only the list forgets them. */
export function forgetHost(host: WebContents): void {
  for (const [id, entry] of entries) if (entry.host === host && entry.item === null) entries.delete(id);
}
