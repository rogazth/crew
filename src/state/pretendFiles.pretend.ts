import type { Carried } from "../lib/carry";
import type { Act } from "../lib/client/acting";
import { fileKey, isWithin } from "../lib/filePlace";
import { fileOf, folderOf } from "../lib/paths";
import { readFile } from "../lib/readFile";
import type { FolderEntry } from "../lib/protocol";
import { shelf } from "../lib/shelf";

/**
 * Files on a machine whose crewd can't move or delete them, acted out: nothing on its disk is touched. What was moved is listed where it
 * went and not where it was, and is read from where it is. Kept in the window.
 */

/** One that is somewhere else than on the disk. `real`: where its machine has it. */
type Placed = { path: string; dir: boolean; real: string };
type Moved = { placed: Placed[]; gone: string[] };

const kept = shelf<Moved>("crew:pretend-files");
const held = new Map<string, Promise<Moved>>();
const movedOn = (envId: string) => held.get(envId) ?? held.set(envId, kept.get(envId).then((moved) => moved ?? { placed: [], gone: [] }, () => ({ placed: [], gone: [] }))).get(envId)!;

/** Files that only the window has, by where they would be. */
export const bytes = shelf<Blob>("crew:pretend-bytes");
type Finder = (envId: string, path: string) => Promise<Blob | undefined>;
let find: Finder = () => Promise.resolve(undefined);
/** Who else has files here. */
export const alsoHas = (finder: Finder) => void (find = finder);
const blobAt = async (envId: string, path: string) => (await bytes.get(fileKey({ envId, path })).catch(() => undefined)) ?? find(envId, path);

/** Whether what is at a path is in the window alone: its machine has nothing there to serve or to open. */
export async function holds(envId: string, path: string): Promise<boolean> {
  const real = realOf(await movedOn(envId), path);
  return real !== null && (await blobAt(envId, real)) !== undefined;
}

const isOn = (path: string, at: string) => path === at || isWithin(at, path);
const swapped = (path: string, from: string, to: string) => to + path.slice(from.length);

/** Where its machine has what is at a path; null when there is nothing there any more. */
function realOf({ placed, gone }: Moved, path: string): string | null {
  const at = placed.filter((one) => isOn(path, one.path)).toSorted((a, b) => b.path.length - a.path.length)[0];
  const away = gone.filter((one) => isOn(path, one)).toSorted((a, b) => b.length - a.length)[0];
  if (away && (!at || away.length > at.path.length)) return null;
  return at ? swapped(path, at.path, at.real) : path;
}
const nothingAt = (path: string) => new Error(`No such file or directory: ${path} (os error 2)`);

const byName = (a: FolderEntry, b: FolderEntry) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, "en", { sensitivity: "base" });
async function listed(moved: Moved, path: string, ask: (path: string) => Promise<FolderEntry[]>): Promise<FolderEntry[]> {
  if (moved.placed.length + moved.gone.length === 0) return ask(path);
  const real = realOf(moved, path);
  if (real === null) throw nothingAt(path);
  const entries = (real.startsWith(ADDED) ? [] : await ask(real)).map((entry) => ({ ...entry, path: swapped(entry.path, real, path) }));
  const here = moved.placed.filter((one) => folderOf(one.path) === path).map(({ path, dir }) => ({ name: fileOf(path), path, dir, ignored: false }));
  return [...entries.filter((entry) => !moved.gone.includes(entry.path) && !here.some((one) => one.path === entry.path)), ...here].toSorted(byName);
}

const TRASH = "/crew-trash/";
const ADDED = "/crew-added/";
/** The machines that were found to need it. */
const acted = new Set<string>();

/** Adds a file, here. False when its machine does take them. */
export async function addHere(envId: string, path: string, from: File | Carried, folders: readonly string[]): Promise<boolean> {
  if (!acted.has(envId)) return false;
  const moved = await movedOn(envId);
  const blob = from instanceof File ? from : await readFile(from.path, from.envId);
  const real = `${ADDED}${crypto.randomUUID()}/${fileOf(path)}`;
  await bytes.put(fileKey({ envId, path: real }), new Blob([await blob.arrayBuffer()], { type: blob.type }));
  for (const folder of folders) if (!moved.placed.some((one) => one.path === folder)) moved.placed.push({ path: folder, dir: true, real: `${ADDED}${crypto.randomUUID()}` });
  moved.placed.push({ path, dir: false, real });
  await kept.put(envId, moved);
  return true;
}

export const act: Act = async (method, params, env = "local", ask) => {
  const path = params.path as string;
  if (method === "path_move" || method === "path_trash" || method === "path_restore") {
    try {
      const done = await ask(method, params, env);
      acted.delete(env);
      return done;
    } catch (failure) {
      if (!(failure instanceof Error) || !failure.message.startsWith("Unknown method")) throw failure;
      acted.add(env);
    }
    if (method === "path_trash") {
      const { path: at } = await move(env, path, `${TRASH}${crypto.randomUUID()}/${fileOf(path)}`, ask);
      return { path, held: at, system: false };
    }
    return method === "path_restore" ? move(env, params.held as string, path, ask) : move(env, params.from as string, params.to as string, ask);
  }
  const moved = await movedOn(env);
  if (method === "list_folder") return listed(moved, path, (real) => ask<FolderEntry[]>(method, { ...params, path: real }, env));
  const real = realOf(moved, path);
  const blob = real === null ? undefined : await blobAt(env, real);
  if (method === "path_is_file") return blob ? true : real === null ? false : ask(method, { ...params, path: real }, env);
  if (real === null) throw nothingAt(path);
  if (!blob) return ask(method, { ...params, path: real }, env);
  if (method === "write_text_file") {
    await bytes.put(fileKey({ envId: env, path: real }), new Blob([params.contents as string]));
    return { conflict: false };
  }
  if (method === "read_text_file") return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await blob.arrayBuffer());
  const [offset, length] = [params.offset as number, params.length as number];
  return { size: blob.size, data: await base64Of(blob.slice(offset, offset + length)) };
};

const base64Of = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done((reader.result as string).replace(/^[^,]*,/, "").replace(/^data:$/, ""));
    reader.onerror = () => fail(reader.error ?? new Error("It could not be read"));
    reader.readAsDataURL(blob);
  });

async function move(env: string, from: string, to: string, ask: Parameters<Act>[3]) {
  const moved = await movedOn(env);
  const list = (folder: string) => listed(moved, folder, (real) => ask<FolderEntry[]>("list_folder", { path: real }, env));
  const trashed = moved.placed.find((one) => one.path === from);
  const dir = trashed?.dir ?? (await list(folderOf(from))).find((entry) => entry.path === from)?.dir;
  if (dir === undefined) throw new Error(`There is nothing at ${from}`);
  if (dir && isWithin(from, to)) throw new Error("A folder can’t go inside itself");
  if (!to.startsWith(TRASH) && (await list(folderOf(to))).some((entry) => entry.path === to)) return { path: to, clash: true };
  const real = realOf(moved, from)!;
  const along = (one: string) => (isOn(one, from) ? swapped(one, from, to) : one);
  moved.placed = moved.placed.filter((one) => one !== trashed).map((one) => ({ ...one, path: along(one.path) }));
  moved.gone = moved.gone.map(along);
  if (!trashed || real === from) moved.gone.push(from);
  // Back where it was, there is nothing to act out.
  if (real === to) moved.gone = moved.gone.filter((one) => one !== to);
  else moved.placed.push({ path: to, dir, real });
  await kept.put(env, moved);
  return { path: to, clash: false };
}
