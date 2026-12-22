// Each workspace's icon as the window draws it, asked of the daemon that holds the workspace
// (`crew_core::workspace_icon`), which looks in its repo and keeps the user's choice. The rail asks
// for what each shows; the face on the settings page uploads another or goes back to the default.
import * as api from "./api";
import type { IconUpload, WorkspaceIcon, WorkspaceIconSet } from "./protocol";

/** How long a workspace stays in front before it is worth asking again: ⌘1‥9 run past it untouched. */
export const SETTLE = 1_500;
/** What the file picker offers: the kinds the daemon keeps. */
export const UPLOAD_TYPES = "image/png,image/svg+xml,image/webp,image/jpeg,image/x-icon,image/vnd.microsoft.icon";
/** The largest image the daemon keeps. */
export const MAX_UPLOAD = 2 * 1024 * 1024;

const icons = new Map<string, WorkspaceIcon>();
const asking = new Map<string, Promise<WorkspaceIcon | null>>();
/** What went wrong with the last choice or upload, for the settings page to say. */
const problems = new Map<string, string>();
/**
 * How many choices have been sent for each workspace. An answer to a question
 * asked before the latest choice is older than what that choice answers with:
 * the daemon answers them side by side, and a slow look in the repo can come
 * back after the choice did.
 */
const choicesSent = new Map<string, number>();
/** How many times the daemon said each workspace changed: an answer to a question asked before the latest is as old. */
const changes = new Map<string, number>();
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version++;
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes whenever any icon does: for useSyncExternalStore. */
export function snapshot(): number {
  return version;
}

export function iconOf(workspaceId: string): WorkspaceIcon | undefined {
  return icons.get(workspaceId);
}

/** What the workspace shows: an image's data URL, or null for its initials. */
export function imageOf(workspaceId: string): string | null {
  return icons.get(workspaceId)?.image ?? null;
}

/** Whether its image is the person's, of any shape: it fills the tile. One from the repo is a logo, shown whole. */
export function fills(workspaceId: string): boolean {
  return icons.get(workspaceId)?.choice === "upload";
}

/**
 * Asks the daemon again. `look`: it looks in the repo now; `choices`: with
 * what there is to pick from. The same question asked while one is out
 * waits on that one. A failure keeps what was shown.
 */
export function refresh(workspaceId: string, opts: { look?: boolean; choices?: boolean } = {}): Promise<WorkspaceIcon | null> {
  const key = `${workspaceId}:${opts.look ? 1 : 0}:${opts.choices ? 1 : 0}`;
  const pending = asking.get(key);
  if (pending) return pending;
  const sent = choicesSent.get(workspaceId) ?? 0;
  const seen = changes.get(workspaceId) ?? 0;
  // The image drawn now is not sent again: the rail asks each time the window comes back.
  const have = opts.choices ? undefined : (icons.get(workspaceId)?.stamp ?? undefined);
  const ask = api
    .getWorkspaceIcon(workspaceId, { ...opts, ...(have !== undefined && { have }) })
    .then((icon) => {
      if ((choicesSent.get(workspaceId) ?? 0) === sent && (changes.get(workspaceId) ?? 0) === seen) keep(workspaceId, icon, opts.choices ?? false);
      return icon;
    })
    .catch(() => null)
    .finally(() => {
      if (asking.get(key) === ask) asking.delete(key);
    });
  asking.set(key, ask);
  return ask;
}

/** The daemon says the workspace changed, perhaps its icon: asked anew, waiting on no question already out. */
export function changed(workspaceId: string): Promise<WorkspaceIcon | null> {
  changes.set(workspaceId, (changes.get(workspaceId) ?? 0) + 1);
  for (const key of asking.keys()) if (key.startsWith(`${workspaceId}:`)) asking.delete(key);
  return refresh(workspaceId, { look: true });
}

/** Keeps the user's choice through the daemon, and what it answers with. */
export async function choose(workspaceId: string, choice: Omit<WorkspaceIconSet, "id">): Promise<WorkspaceIcon> {
  const sent = (choicesSent.get(workspaceId) ?? 0) + 1;
  choicesSent.set(workspaceId, sent);
  const icon = await api.setWorkspaceIcon(workspaceId, choice);
  // A choice made after this one has the last word.
  if (choicesSent.get(workspaceId) === sent) keep(workspaceId, icon, true);
  return icon;
}

export function problemOf(workspaceId: string): string | null {
  return problems.get(workspaceId) ?? null;
}

/** A choice made on the settings page: what goes wrong is kept for it to say, and the next choice clears it. */
export async function pick(workspaceId: string, choice: Omit<WorkspaceIconSet, "id"> | (() => Promise<Omit<WorkspaceIconSet, "id">>)) {
  if (problems.delete(workspaceId)) emit();
  try {
    await choose(workspaceId, typeof choice === "function" ? await choice() : choice);
  } catch (failure) {
    problems.set(workspaceId, failure instanceof Error ? failure.message : String(failure));
    emit();
  }
}

/** A picked or dropped image, kept as the workspace's icon by the daemon that holds it. */
export function upload(workspaceId: string, file: File): Promise<void> {
  return pick(workspaceId, async () => ({ choice: "upload", upload: await readUpload(file) }));
}

/**
 * An answer without the choices keeps those read before; one that names the
 * image drawn now by its stamp alone keeps that image; the same answer again
 * draws nothing.
 */
function keep(workspaceId: string, answer: WorkspaceIcon, choices: boolean) {
  const before = icons.get(workspaceId);
  const unsent = answer.image === null && answer.stamp !== null;
  if (unsent && before?.stamp !== answer.stamp) return;
  const next = unsent && before ? { ...answer, image: before.image } : answer;
  const merged = choices || !before ? next : { ...next, found: before.found, uploaded: before.uploaded };
  if (before && sameIcon(before, merged)) return;
  icons.set(workspaceId, merged);
  emit();
}

export function sameIcon(a: WorkspaceIcon, b: WorkspaceIcon): boolean {
  return (
    a.choice === b.choice &&
    a.path === b.path &&
    a.image === b.image &&
    a.stamp === b.stamp &&
    a.uploaded === b.uploaded &&
    a.found.length === b.found.length &&
    a.found.every((file, i) => file.path === b.found[i]?.path && file.image === b.found[i]?.image)
  );
}

/** A file's image type: what the browser says, else what its name says (an .ico often comes untyped). */
export function mimeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const byExt: Record<string, string> = {
    png: "image/png",
    svg: "image/svg+xml",
    webp: "image/webp",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    ico: "image/x-icon",
  };
  return byExt[ext] ?? "";
}

/** A data URL's base64 bytes, as an upload carries them; null when it is not base64. */
export function splitDataUrl(url: string, mime: string): IconUpload | null {
  const at = url.indexOf(";base64,");
  if (!url.startsWith("data:") || at < 0) return null;
  return { mime, data: url.slice(at + ";base64,".length) };
}

/** A picked or dropped file, read for the daemon; refused here when too big or not an image. */
export function readUpload(file: File): Promise<IconUpload> {
  const mime = mimeOf(file);
  if (!UPLOAD_TYPES.split(",").includes(mime)) return Promise.reject(new Error("Use a PNG, SVG, WebP, JPEG or ICO image"));
  if (file.size > MAX_UPLOAD) return Promise.reject(new Error("The image is over 2 MB"));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const upload = splitDataUrl(String(reader.result), mime);
      if (upload) resolve(upload);
      else reject(new Error("The image could not be read"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("The image could not be read"));
    reader.readAsDataURL(file);
  });
}

/** For tests: forgets every icon. */
export function resetWorkspaceIcons() {
  icons.clear();
  asking.clear();
  problems.clear();
  choicesSent.clear();
  changes.clear();
  version = 0;
}
