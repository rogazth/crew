import { client } from "../lib/client";
import { envOf } from "../lib/client/registry";
import { namesOf } from "../lib/carry";
import { canHold, folderAt, folderKey, followed, holderOf, isUnder, nameOf, pathIn, wrongName, type Folder } from "../lib/libraryFolders";
import type { LibraryFolderPlaced, LibraryUndo } from "../lib/libraryContract";
import { machineAnswers } from "./machineAnswers";
import { machineName } from "./machines";
import { folderGone } from "./libraryPlace";
import { sayDone, sayFailed } from "./undo";
import { changeFolders, libraryOf, reloadWorkspaceLibrary } from "./workspaceLibrary";

/** What the person does to the order of a workspace's library. Each machine has its own files, so what is done to several of them is asked of each. */

/** A file of the library, as far as it takes to put it somewhere. */
export type Filed = { id: string; envId: string; name: string; original?: boolean | undefined };

/** Their `folder` is where each is, and not that it is one. */
export const filesSaid = (files: readonly Filed[]) => namesOf(files.map(({ name }) => ({ name })));

export const placeOfLibrary = (workspaceId: string) => `library:${workspaceId}`;

/** What a machine could not do, for the person to read. */
class Said extends Error {}
const saidBy = (envId: string) => (failure: unknown) => {
  throw failure instanceof Error && failure.name === "EnvDown" ? new Said(`${machineName(envId)} is off`) : failure;
};
const ask = <T>(envId: string, method: string, params: object) => client.request<T>(method, params, envId).catch(saidBy(envId));

type Was = { envId: string; undo: LibraryUndo };

/** Asks each, and answers with what each was; `failure` is the first of those that could not. */
async function askEach(envs: readonly string[], act: (envId: string) => Promise<LibraryUndo>): Promise<{ was: Was[]; failure?: unknown }> {
  const answers = await Promise.allSettled(envs.map(async (envId) => ({ envId, undo: await act(envId) })));
  const failed = answers.find((answer) => answer.status === "rejected");
  return { was: answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : [])), ...(failed && { failure: failed.reason as unknown }) };
}

/** Puts it all back as it was. */
async function putBack(workspaceId: string, was: readonly Was[]) {
  try {
    await Promise.all(was.map(({ envId, undo }) => ask(envId, "library_undo", undo)));
  } finally {
    reloadWorkspaceLibrary(workspaceId);
  }
}

const changed = ({ undo }: Was) => undo.files.length + undo.folders.length > 0;

/** Does something to files, wherever they are, and says so with the way back. */
async function toFiles(workspaceId: string, files: readonly Filed[], method: "library_move" | "library_delete" | "library_keep", params: object, said: { title: string; text?: string; failed: string }) {
  const envs = [...new Set(files.map(({ envId }) => envId))];
  const { was, failure } = await askEach(envs, (envId) => ask(envId, method, { workspaceId, files: files.filter((file) => file.envId === envId).map(({ id }) => id), ...params }));
  reloadWorkspaceLibrary(workspaceId);
  const done = was.filter(changed);
  if (done.length > 0) sayDone(placeOfLibrary(workspaceId), { title: said.title, text: said.text }, () => putBack(workspaceId, done));
  if (failure) sayFailed(said.failed, failure);
}

/** Into a folder of the person's, or out of the one they are in (null). */
export function moveFiles(workspaceId: string, files: readonly Filed[], folder: string | null, out?: string) {
  const what = filesSaid(files);
  const title = folder ? `${what} moved to ${nameOf(folder)}` : `${what} taken out of ${out ? nameOf(out) : "the folder"}`;
  return toFiles(workspaceId, files, "library_move", { folder }, { title, failed: `Could not move ${what}` });
}

export function deleteFiles(workspaceId: string, files: readonly Filed[]) {
  const what = filesSaid(files);
  const own = files.filter(({ original }) => original).length;
  // Of the person's own file the library has only where it is.
  const text = own === 0 ? undefined : files.length === 1 ? "The file itself is still where it was" : "Files of your own are still where they were";
  return toFiles(workspaceId, files, "library_delete", {}, { title: own === files.length ? `${what} taken off the Library` : `${what} deleted`, ...(text && { text }), failed: `Could not delete ${what}` });
}

/** For them not to be deleted once their days are over, or for them to be. */
export function keepFiles(workspaceId: string, files: readonly Filed[], keep: boolean) {
  const what = filesSaid(files);
  return toFiles(workspaceId, files, "library_keep", { keep }, { title: keep ? `${what} kept forever` : `${what} will be deleted in 30 days`, failed: `Could not ${keep ? "keep" : "change"} ${what}` });
}

const foldersOf = (workspaceId: string) => libraryOf(workspaceId)?.folders ?? [];
const answers = (envId: string) => machineAnswers(envId) === "yes";

/** The machine something new goes on: one that has the folder it goes in, else the workspace's own. */
export function machineFor(workspaceId: string, folder: string): string {
  const { takes = [] } = libraryOf(workspaceId) ?? {};
  const own = envOf(workspaceId);
  const those = [...(folderAt(foldersOf(workspaceId), folder)?.on ?? []), own, ...takes].filter((envId) => takes.includes(envId));
  return those.find(answers) ?? those[0] ?? own;
}

/** Makes a folder. Why it could not be, or null. */
export async function makeFolder(workspaceId: string, path: string): Promise<string | null> {
  const wrong = wrongName(foldersOf(workspaceId), holderOf(path), nameOf(path));
  if (wrong) return wrong;
  const envId = machineFor(workspaceId, holderOf(path));
  try {
    const { folder } = await ask<LibraryFolderPlaced>(envId, "library_folder_create", { workspaceId, folder: path });
    changeFolders(workspaceId, [envId], (folders) => [...folders.filter(({ key }) => key !== folderKey(folder)), { path: folder, key: folderKey(folder), files: 0 }]);
  } catch (failure) {
    return said(failure);
  }
  reloadWorkspaceLibrary(workspaceId);
  return null;
}

const said = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

const TAKEN = "That name is taken";
/** One folder on several machines moves on all of those that answer, or on none. */
async function moveOnEach(workspaceId: string, on: readonly string[], folder: string, to: string): Promise<string | null> {
  const there = on.filter(answers);
  if (there.length === 0) return `${on.map(machineName).join(" and ")} ${on.length === 1 ? "is" : "are"} off`;
  const move = (envId: string, from: string, to: string) => ask<LibraryFolderPlaced>(envId, "library_folder_move", { workspaceId, folder: from, to });
  const tried = await Promise.allSettled(there.map((envId) => move(envId, folder, to)));
  const why = tried.flatMap((one) => (one.status === "rejected" ? [said(one.reason)] : one.value.clash ? [TAKEN] : []))[0];
  if (why === undefined) return null;
  // Else it would be in two places.
  await Promise.allSettled(tried.flatMap((one, at) => (one.status === "fulfilled" && !one.value.clash ? [move(there[at]!, to, folder)] : [])));
  return why;
}

/** Another name, or another place. Why it could not be, or null. */
async function placeFolder(workspaceId: string, { path, on }: Folder, to: string): Promise<string | null> {
  const why = wrongName(foldersOf(workspaceId), holderOf(to), nameOf(to), path) ?? (await moveOnEach(workspaceId, on, path, to));
  if (!why) {
    changeFolders(workspaceId, on, (folders) => folders.map((folder) => (isUnder(folder.path, path) ? { ...folder, path: followed(folder.path, path, to), key: folderKey(followed(folder.path, path, to)) } : folder)));
    folderGone(workspaceId, path, to);
  }
  reloadWorkspaceLibrary(workspaceId);
  return why;
}

export const renameFolder = (workspaceId: string, folder: Folder, name: string) => placeFolder(workspaceId, folder, pathIn(holderOf(folder.path), name));

export async function moveFolder(workspaceId: string, folder: Folder, holder: string) {
  if (!canHold(holder, folder.path)) return;
  const name = nameOf(folder.path);
  const to = pathIn(holder, name);
  const why = await placeFolder(workspaceId, folder, to);
  if (why) return sayFailed(`Could not move ${name}`, why);
  sayDone(placeOfLibrary(workspaceId), { title: `${name} moved to ${holder ? nameOf(holder) : "the Library"}` }, async () => {
    const wrong = await placeFolder(workspaceId, { ...folder, path: to }, folder.path);
    if (wrong) throw new Said(wrong);
  });
}

/** With the folders inside it. Its files go with it, or are left in no folder. */
export async function deleteFolder(workspaceId: string, { path, on, files }: Folder, withFiles: boolean) {
  const name = nameOf(path);
  const there = on.filter(answers);
  if (there.length === 0) return sayFailed(`Could not delete ${name}`, `${on.map(machineName).join(" and ")} ${on.length === 1 ? "is" : "are"} off`);
  const { was, failure } = await askEach(there, (envId) => ask(envId, "library_folder_delete", { workspaceId, folder: path, withFiles }));
  if (was.length > 0) {
    changeFolders(workspaceId, was.map(({ envId }) => envId), (folders) => folders.filter((folder) => !isUnder(folder.path, path)));
    folderGone(workspaceId, path, null);
  }
  reloadWorkspaceLibrary(workspaceId);
  const title = files === 0 ? `${name} deleted` : withFiles ? `${name} deleted with ${files === 1 ? "its file" : `its ${files} files`}` : `${name} deleted`;
  if (was.length > 0) sayDone(placeOfLibrary(workspaceId), { title, ...(files > 0 && !withFiles && { text: `${files === 1 ? "Its file is" : "Its files are"} in the Library, in no folder` }) }, () => putBack(workspaceId, was));
  if (failure) sayFailed(`Could not delete ${name}`, failure);
}
