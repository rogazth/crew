import type { Act } from "../lib/client/acting";
import { workspaceOn } from "../lib/client/registry";
import type { Carried } from "../lib/carry";
import { fileKey } from "../lib/filePlace";
import { byOrder, extOf, freeName } from "../lib/library";
import { folderKey, followed, holderOf, isUnder } from "../lib/libraryFolders";
import { hasWords } from "../lib/memory";
import type { LibraryAsk, LibraryFolderPlaced, LibrarySource, LibraryUndo, WorkspaceFile, WorkspaceLibrary } from "../lib/libraryContract";
import { shelf } from "../lib/shelf";
import type { LibraryKeep } from "../lib/protocol";
import { isUnknown } from "./botReader";
import { readFile } from "../lib/readFile";
import { SAMPLE_FOLDERS, SAMPLE_FROM, SAMPLES } from "./librarySamples.pretend";
import { alsoHas, bytes } from "./pretendFiles.pretend";

/**
 * A workspace's library on a machine whose crewd keeps none, or knows no folders, acted out by the same contract: folders, moving, deleting
 * and undoing, and files that are added, whose bytes stay in the window. Under them is what the machine does say, or files that are made up.
 * Of the machine's own only what it does know how is done to it: a crewd that says which ones are kept keeps them and lets go of them.
 */
type Added = { id: string; name: string; size: number; sentAt: number; path: string };
type Kept = { folders: string[]; added: Added[]; /** Where each one is that is not where it came: in a folder, or in none. */ put: Record<string, string | null>; gone: string[]; /** Those told to be kept, or when they go. */ stay?: Record<string, true | number> };

const shelved = shelf<Kept>("crew:pretend-library");
const held = new Map<string, Promise<Kept>>();
const keyOf = (workspaceId: string, envId: string) => `${envId} ${workspaceId}`;
const keptOf = (key: string) => {
  const fresh = (): Kept => ({ folders: [...SAMPLE_FOLDERS], added: [], put: {}, gone: [] });
  return held.get(key) ?? held.set(key, shelved.get(key).then((kept) => kept ?? fresh(), fresh)).get(key)!;
};
/** The machines that were found to need it. */
const acted = new Set<string>();

const DAYS_30 = 30 * 86_400_000;
const folderOn = (workspaceId: string, envId: string) => {
  const workspace = workspaceOn(workspaceId, envId);
  return `${workspace?.root || workspace?.path || ""}/.crew/library`;
};

type Base = { files: WorkspaceFile[]; sources: LibrarySource[] };
const made = (workspaceId: string, envId: string): Base => ({
  files: SAMPLES.map(({ id, name, size, sentAt, from, folder }) => ({ id, name, size, sentAt, from, given: false, sessionId: null, missing: false, path: `${folderOn(workspaceId, envId)}/${name}`, ...(folder && { folder }) })),
  sources: Object.entries(SAMPLE_FROM).map(([id, [name, bot]]) => ({ id, name, bot })),
});
/** The machines whose files are made up: of another, what it says it keeps is its own. */
const invented = new Set<string>();
alsoHas((envId, path) => Promise.resolve(invented.has(envId) && path.includes("/.crew/library/") ? SAMPLES.find(({ name }) => path.endsWith(`/${name}`))?.holds() : undefined));

/** All its machine has, for one that knows no folders. */
async function everything(workspaceId: string, first: WorkspaceLibrary, askFor: (params: object) => Promise<WorkspaceLibrary>): Promise<Base> {
  const files: WorkspaceFile[] = [];
  let page = first;
  for (;;) {
    files.push(...page.files);
    if (!page.next) return { files, sources: first.sources };
    page = await askFor({ workspaceId, limit: 200, before: page.next });
  }
}

const HERE = "you";
function filesOf(kept: Kept, base: Base): WorkspaceFile[] {
  const added = kept.added.map((file): WorkspaceFile => ({ ...file, given: true, from: HERE, sessionId: null, missing: false }));
  return [...added, ...base.files].flatMap(({ folder: was, expiresAt, ...file }) => {
    if (kept.gone.includes(file.id)) return [];
    const folder = file.id in kept.put ? kept.put[file.id] : was;
    const { alone, goes } = stayOf(kept, { ...file, expiresAt });
    const stays = Boolean(folder) || alone;
    return [{ ...file, ...(folder && { folder }), kept: stays, ...(!stays && { expiresAt: goes }) }];
  });
}
/** Whether it is kept wherever it is, and when it goes if not. */
function stayOf(kept: Kept, { id, sentAt, kept: says, expiresAt }: Pick<WorkspaceFile, "id" | "sentAt" | "kept"> & { expiresAt?: number | undefined }) {
  if (says !== undefined) return { alone: says, goes: expiresAt ?? sentAt + DAYS_30 };
  const told = kept.stay?.[id];
  return { alone: told === undefined ? id.startsWith("added-") : told === true, goes: typeof told === "number" ? told : sentAt + DAYS_30 };
}

function answer(kept: Kept, base: Base, { folder, from, query = "", only, except, order = "last", before, limit = 90 }: Partial<LibraryAsk>): WorkspaceLibrary {
  const all = filesOf(kept, base);
  const from_ = (file: WorkspaceFile) => (file.given ? HERE : file.from);
  const names = new Map(base.sources.map(({ id, name }) => [id, name]));
  const inFolder = (file: WorkspaceFile, deep: boolean) =>
    folder === undefined || (folder === "" ? file.folder === undefined : file.folder !== undefined && (deep ? isUnder(file.folder, folder) : folderKey(file.folder) === folderKey(folder)));
  const there = all.filter((file) => inFolder(file, query !== "") && (from === undefined || from_(file) === from));
  const found = there
    .filter(({ name }) => (!only || only.includes(extOf(name))) && !except?.includes(extOf(name)))
    .filter((file) => !query || hasWords(file.name, query) || hasWords(names.get(from_(file)) ?? "You", query))
    .toSorted(byOrder(order));
  const start = Number(before ?? 0);
  const last = (files: readonly WorkspaceFile[]) => (files.length > 0 ? { lastAt: Math.max(...files.map(({ sentAt }) => sentAt)) } : {});
  const sources = [...base.sources.filter(({ id }) => id !== HERE), { id: HERE, name: "You", bot: false }].flatMap((source) => {
    const files = all.filter((file) => from_(file) === source.id);
    return files.length > 0 ? [{ ...source, files: files.length, ...last(files) }] : [];
  });
  return {
    files: found.slice(start, start + limit),
    next: start + limit < found.length ? String(start + limit) : null,
    total: found.length,
    types: [...new Set(there.map(({ name }) => extOf(name)))],
    sources: sources.toSorted((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)),
    folders: kept.folders.toSorted((a, b) => a.localeCompare(b)).map((path) => {
      const files = all.filter((file) => file.folder !== undefined && isUnder(file.folder, path));
      return { path, key: folderKey(path), files: files.length, ...last(files) };
    }),
  };
}

const has = (kept: Kept, path: string) => kept.folders.find((one) => folderKey(one) === folderKey(path));
/** With those it is in. */
function make(kept: Kept, path: string): string {
  const there = has(kept, path);
  if (there) return there;
  const holder = holderOf(path);
  const at = (holder ? `${make(kept, holder)}/` : "") + path.slice(path.lastIndexOf("/") + 1);
  kept.folders.push(at);
  return at;
}

async function change(kept: Kept, method: string, params: Record<string, unknown>, base: Base, ask: (params: object) => Promise<unknown>): Promise<unknown> {
  const { folder, files = [], workspaceId } = params as { folder: string; files: string[]; workspaceId: string };
  // Its machine keeps these and lets go of them. What is said of one here says nothing of that, so undoing leaves it alone.
  const own = new Set(base.files.flatMap((file) => (file.kept === undefined ? [] : [file.id])));
  const were = (ids: readonly string[]): LibraryUndo["files"] => filesOf(kept, base).filter(({ id }) => ids.includes(id)).map(({ id, sentAt, folder = null }) => {
    if (own.has(id)) return { id, folder };
    const { alone, goes } = stayOf(kept, { id, sentAt });
    return { id, folder, kept: alone, ...(!alone && { expiresAt: goes }) };
  });
  if (method === "library_folder_create") return { folder: make(kept, folder), clash: false } satisfies LibraryFolderPlaced;
  if (method === "library_folder_move") {
    const { to } = params as { to: string };
    if (has(kept, to) && folderKey(to) !== folderKey(folder)) return { folder, clash: true };
    // Before it is moved: they are in it by its path.
    for (const file of filesOf(kept, base)) if (file.folder && isUnder(file.folder, folder)) kept.put[file.id] = followed(file.folder, folder, to);
    kept.folders = kept.folders.map((one) => followed(one, folder, to));
    if (holderOf(to)) make(kept, holderOf(to));
    return { folder: to, clash: false };
  }
  if (method === "library_folder_delete") {
    const inside = filesOf(kept, base).filter((file) => file.folder && isUnder(file.folder, folder)).map(({ id }) => id);
    const undo: LibraryUndo = { workspaceId, folders: kept.folders.filter((one) => isUnder(one, folder)), files: were(inside) };
    kept.folders = kept.folders.filter((one) => !isUnder(one, folder));
    if (params.withFiles) kept.gone.push(...inside);
    else for (const id of inside) kept.put[id] = null;
    return undo;
  }
  if (method === "library_move") {
    const to = folder === null ? null : make(kept, folder);
    const undo: LibraryUndo = { workspaceId, folders: [], files: were(files).filter((one) => one.folder !== to) };
    for (const { id } of undo.files) kept.put[id] = to;
    return undo;
  }
  if (method === "library_delete") {
    const undo: LibraryUndo = { workspaceId, folders: [], files: were(files) };
    kept.gone.push(...undo.files.map(({ id }) => id));
    return undo;
  }
  if (method === "library_keep") {
    const { keep } = params as LibraryKeep;
    const theirs = files.filter((id) => own.has(id));
    const real = theirs.length > 0 ? ((await ask({ workspaceId, files: theirs, keep })) as LibraryUndo).files : [];
    const here = were(files.filter((id) => !own.has(id))).filter((one) => one.kept !== keep);
    kept.stay = { ...kept.stay, ...Object.fromEntries(here.map(({ id }) => [id, keep || Date.now() + DAYS_30])) };
    return { workspaceId, folders: [], files: [...real, ...here] } satisfies LibraryUndo;
  }
  const all = params as unknown as LibraryUndo;
  const theirs = all.files.filter(({ id, kept }) => kept !== undefined && own.has(id));
  if (theirs.length > 0) await ask({ workspaceId, folders: [], files: theirs });
  const undo = { ...all, files: all.files.filter((file) => !theirs.includes(file)) };
  for (const path of undo.folders) make(kept, path);
  for (const { id, folder, kept: stayed, expiresAt } of undo.files) {
    kept.put[id] = folder ? make(kept, folder) : null;
    if (stayed || expiresAt !== undefined) kept.stay = { ...kept.stay, [id]: stayed || expiresAt! };
  }
  kept.gone = kept.gone.filter((id) => !undo.files.some((one) => one.id === id));
  return { files: all.files.map(({ id }) => id) };
}

const bases = new Map<string, Base>();

export const act: Act = async (method, params, env = "local", ask) => {
  const workspaceId = params.workspaceId as string;
  const key = keyOf(workspaceId, env);
  if (method === "library_workspace") {
    // Where a further page of what is acted out starts means nothing to crewd.
    if (params.before && acted.has(key)) return answer(await keptOf(key), bases.get(key)!, params);
    const askFor = (given: object) => ask<WorkspaceLibrary>(method, given, env);
    try {
      const real = await askFor(params);
      if (real.folders) {
        acted.delete(key);
        return real;
      }
      bases.set(key, await everything(workspaceId, await askFor({ workspaceId, limit: 200 }), askFor));
    } catch (failure) {
      if (!isUnknown(failure)) throw failure;
      bases.set(key, made(workspaceId, env));
      invented.add(env);
    }
    acted.add(key);
    return answer(await keptOf(key), bases.get(key)!, params);
  }
  if (!acted.has(key)) return ask(method, params, env);
  const kept = await keptOf(key);
  const answered = await change(kept, method, params, bases.get(key)!, (given) => ask(method, given, env));
  await shelved.put(key, kept);
  return answered;
};

let serial = 0;
/** Adds a file, here. Null when its machine does take them. */
export async function keep(workspaceId: string, envId: string, folder: string, name: string, from: File | Carried): Promise<{ id: string; size: number } | null> {
  const key = keyOf(workspaceId, envId);
  if (!acted.has(key)) return null;
  const blob = from instanceof File ? from : await readFile(from.path, from.envId);
  // Read now: the file on the disk may change, or go.
  const own = new Blob([await blob.arrayBuffer()], { type: blob.type });
  const kept = await keptOf(key);
  // From here to where it is among them nothing waits: two may come together.
  const taken = new Set(filesOf({ ...kept, gone: [] }, bases.get(key)!).map((file) => folderKey(file.name)));
  const called = freeName((one) => taken.has(folderKey(one)), name);
  serial = Math.max(serial + 1, Date.now());
  const file: Added = { id: `added-${serial}`, name: called, size: own.size, sentAt: Date.now(), path: `${folderOn(workspaceId, envId)}/${called}` };
  kept.added.push(file);
  if (folder) kept.put[file.id] = make(kept, folder);
  await bytes.put(fileKey({ envId, path: file.path }), own);
  await shelved.put(key, kept);
  return file;
}
