import { client } from "../lib/client";
import { namesOf, type Carried } from "../lib/carry";
import { freeName, nameParts } from "../lib/library";
import { fileKey, isWithin, type FilePlace } from "../lib/filePlace";
import { fileOf, folderOf } from "../lib/paths";
import { PRETENDS } from "../lib/pretend";
import type { PathPlaced, PathTrashed } from "../lib/libraryContract";
import { fileSource, pathSource, uploadTo } from "../lib/upload";
import { isUnsaved, useFileEdits } from "./fileEdits";
import type { FileRoot } from "./fileRoots";
import { movedTabs } from "./fileTabs";
import { foldersIn, goToRow, openFolder, readFolder, readShown, useFolders } from "./folders";
import { can, useCan } from "./machineCan";
import { machineName } from "./machines";
import { sayDone, sayFailed } from "./undo";

/** What the person does to files where they are on a machine. Nothing goes over anything: a name that is taken is asked for again, or numbered. */

type Thing = FilePlace & { name: string; folder: boolean };
export const placeOfFiles = (root: FileRoot) => `files:${fileKey(root)}`;

/** Whether a machine moves and deletes files. */
export const moves = (envId: string) => can("path_move", envId);
export const useMoves = (envId: string) => useCan("path_move", envId);

const ask = <T>(envId: string, method: string, params: object) =>
  client.request<T>(method, params, envId).catch((failure: unknown) => {
    throw failure instanceof Error && failure.name === "EnvDown" ? new Error(`${machineName(envId)} is off`) : failure;
  });
const said = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

/** The file with something unsaved among those, or in them: what is written in it is of the file where it is. */
const unsavedIn = (things: readonly FilePlace[]) => Object.keys(useFileEdits.getState().unsaved).find((key) => isUnsaved(key) && things.some((thing) => key === fileKey(thing) || isWithin(fileKey(thing), key)));
function mayMove(things: readonly FilePlace[], title: string): boolean {
  const key = unsavedIn(things);
  if (key) sayFailed(title, `Save ${fileOf(key)} first`);
  return !key;
}

/** Of several, only the ones that are in no other of them. */
const outermost = (things: readonly Thing[]) => things.filter((thing) => !things.some((other) => other !== thing && isWithin(other.path, thing.path)));

type Step = { envId: string; from: string; to: string };
async function step({ envId, from, to }: Step): Promise<boolean> {
  const { clash } = await ask<PathPlaced>(envId, "path_move", { from, to });
  if (!clash) movedTabs(envId, from, to);
  return !clash;
}

const inFolder = (folder: string, name: string) => `${folder === "/" ? "" : folder}/${name}`;
/** The names there are in a folder now. */
async function namesIn(root: FileRoot, folder: string): Promise<Set<string>> {
  await readFolder(root, folder);
  return new Set((foldersIn(useFolders.getState(), root).listed[folder] ?? []).map(({ name }) => name));
}
/** Another name in its place. Why it could not be, or null. */
export async function renamePath(root: FileRoot, thing: Thing, name: string): Promise<string | null> {
  if (!mayMove([thing], `Could not rename ${thing.name}`)) return null;
  const to = inFolder(folderOf(thing.path), name);
  try {
    if (!(await step({ envId: root.envId, from: thing.path, to }))) return "That name is taken";
  } catch (failure) {
    return said(failure);
  }
  if (thing.folder && foldersIn(useFolders.getState(), root).opened[thing.path]) openFolder(root, to, true);
  await readShown(root);
  goToRow(root, to);
  return null;
}

export async function makeDir(root: FileRoot, holder: string, name: string): Promise<string | null> {
  try {
    if ((await namesIn(root, holder)).has(name)) return "That name is taken";
    await ask(root.envId, "dir_create", { path: inFolder(holder, name) });
    await readFolder(root, holder);
  } catch (failure) {
    return said(failure);
  }
  goToRow(root, inFolder(holder, name));
  return null;
}

/** Into a folder of the same machine, each by another name when its own is taken. */
export async function movePaths(root: FileRoot, all: readonly Thing[], folder: string) {
  const things = outermost(all).filter(({ path }) => folderOf(path) !== folder && path !== folder && !isWithin(path, folder));
  const what = namesOf(things);
  if (things.length === 0 || !mayMove(things, `Could not move ${what}`)) return;
  const done: Step[] = [];
  let why: unknown;
  try {
    const taken = await namesIn(root, folder);
    for (const { path, name, folder: dir } of things) {
      const free = freeName((one) => taken.has(one), name, dir);
      taken.add(free);
      const one = { envId: root.envId, from: path, to: inFolder(folder, free) };
      if (await step(one)) done.push(one);
    }
  } catch (failure) {
    why = failure;
  }
  await readShown(root);
  if (done.length > 0)
    sayDone(placeOfFiles(root), { title: `${namesOf(things.slice(0, done.length))} moved to ${fileOf(folder)}` }, async () => {
      for (const { envId, from, to } of done.toReversed()) if (!(await step({ envId, from: to, to: from }))) throw new Error(`There is another ${fileOf(from)} there now`);
      await readShown(root);
    });
  if (why) sayFailed(`Could not move ${what}`, why);
}

/** To where they can be got back from. */
export async function trashPaths(root: FileRoot, all: readonly Thing[]) {
  const things = outermost(all);
  const what = namesOf(things);
  if (!mayMove(things, `Could not delete ${what}`)) return;
  const done: PathTrashed[] = [];
  let why: unknown;
  try {
    for (const { path } of things) done.push(await ask<PathTrashed>(root.envId, "path_trash", { path }));
  } catch (failure) {
    why = failure;
  }
  await readShown(root);
  if (done.length > 0)
    sayDone(placeOfFiles(root), { title: `${namesOf(things.slice(0, done.length))} deleted` }, async () => {
      for (const one of done.toReversed()) if ((await ask<PathPlaced>(root.envId, "path_restore", one)).clash) throw new Error(`There is another ${fileOf(one.path)} there now`);
      await readShown(root);
    });
  if (why) sayFailed(`Could not delete ${what}`, why);
}

/** Copies files into a folder: from this computer, or from another machine. `into`: the names down to where each goes in it, in folders that are new. */
export async function addToFolder(root: FileRoot, folder: string, files: readonly { from: File | Carried; into: string }[]) {
  if (files.length === 0) return;
  const { envId } = root;
  const what = files.length === 1 ? files[0]!.from.name : `${files.length} files`;
  // What is new right in the folder, with what is in it.
  const done = new Set<string>();
  let count = 0;
  let why: unknown;
  try {
    const taken = await namesIn(root, folder);
    const called = new Map<string, string>();
    for (const { from, into } of files) {
      const [first = "", ...rest] = into.split("/");
      if (first && !called.has(first)) called.set(first, freeName((one) => taken.has(one), first, true));
      const top = first ? called.get(first)! : freeName((one) => taken.has(one), from.name);
      taken.add(top);
      const names = first ? [top, ...rest] : [];
      const path = await addOne(envId, [folder === "/" ? "" : folder, ...names, first ? from.name : top].join("/"), from, names.map((_, at) => [folder, ...names.slice(0, at + 1)].join("/")));
      done.add(first ? inFolder(folder, top) : path);
      count += 1;
    }
  } catch (failure) {
    why = failure;
  }
  await readShown(root);
  if (count > 0)
    sayDone(placeOfFiles(root), { title: `${count === files.length ? what : `${count} of ${files.length} files`} added to ${fileOf(folder)}` }, async () => {
      for (const path of done) await ask(envId, "path_trash", { path });
      await readShown(root);
    });
  if (why) sayFailed(`Could not add ${what}`, why);
}

async function addOne(envId: string, path: string, from: File | Carried, folders: readonly string[]): Promise<string> {
  if (PRETENDS) {
    const { addHere } = await import("./pretendFiles.pretend");
    if (await addHere(envId, path, from, folders)) return path;
  }
  const source = from instanceof File ? fileSource(from) : await pathSource(from.path, from.envId);
  const name = fileOf(path);
  let at = 1;
  return uploadTo(source, envId, async (id) => {
    // Its name may be taken where it was not looked.
    for (;;) {
      const [stem, ext] = nameParts(name);
      const { path: there, clash } = await ask<PathPlaced>(envId, "upload_place", { id, size: source.size, path: at === 1 ? path : inFolder(folderOf(path), `${stem}-${at}${ext}`) });
      if (!clash) return there;
      at += 1;
    }
  });
}
