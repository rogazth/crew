import { envOfSession } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import type { Carried } from "../lib/carry";
import type { FilePlace } from "../lib/filePlace";
import type { ProjectFile } from "../lib/types";
import { bringFile } from "./bring";
import { attachmentOf, changeDraft, draftOf, dropPreviews, useDrafts, type Attachment } from "./drafts";
import { isPicture } from "./thumbnails";

/** Where its bytes are: here, or on another machine. */
type From = File | FilePlace;
/** `chat`: whose it is now, for that may change while it goes. */
type Going = { chat: string; from: From; stop: AbortController; done: Promise<string> };

/** The files that are not on their chat's machine yet, by attachment. One that failed stays, to be tried again. */
const going = new Map<string, Going>();

/** Changes one file of a draft, or of a message that already left with it. */
function change(sessionId: string, id: string, changes: Partial<Attachment>) {
  const changed = (files: readonly Attachment[]) => (files.some((file) => file.id === id) ? files.map((file) => (file.id === id ? { ...file, ...changes } : file)) : files);
  changeDraft(sessionId, ({ files, out }) => ({ files: changed(files), out: out.map((message) => ({ ...message, files: changed(message.files) })) }));
}

function start(sessionId: string, { id, name, size }: Pick<Attachment, "id" | "name" | "size">, from: From) {
  const stop = new AbortController();
  const say = (changes: Partial<Attachment>) => {
    if (!stop.signal.aborted) change(one.chat, id, changes);
  };
  const done = bringFile(from, envOfSession(sessionId), { name, sent: (sent) => say({ sent }), signal: stop.signal }).then(
    (path) => {
      if (going.get(id) === one) going.delete(id);
      say({ path, sent: size });
      return path;
    },
    (failure: unknown) => {
      const problem = failureText(failure);
      say({ problem });
      throw new Error(`Could not attach ${name}. ${problem}`);
    },
  );
  // Whoever sends it hears of it too.
  done.catch(() => {});
  const one: Going = { chat: sessionId, from, stop, done };
  going.set(id, one);
}

/** Attaches what was picked, pasted or dropped. */
export function attachFiles(sessionId: string, files: readonly File[]) {
  const added = files.map((file, at): Attachment => {
    const name = file.name || `Pasted file ${at + 1}`;
    const picture = isPicture({ name, path: "" }) || /^image\/(?:png|jpe?g|gif|webp)$/.test(file.type);
    return { id: crypto.randomUUID(), name, kind: picture ? "image" : "file", size: file.size, path: null, sent: 0, problem: null, bytes: file, ...(picture && { preview: URL.createObjectURL(file) }) };
  });
  changeDraft(sessionId, (draft) => ({ files: [...draft.files, ...added] }));
  added.forEach((made, at) => start(sessionId, made, files[at]!));
}

/** The files of a draft that is another chat's now. On another machine they go there anew, from here or from where they were. */
export function followDraft(sessionId: string, from: string, to: string) {
  for (const file of draftOf(useDrafts.getState(), sessionId).files) {
    const coming = going.get(file.id);
    if (coming) coming.chat = sessionId;
    if (from === to) continue;
    const source = file.bytes ?? coming?.from ?? (file.path && { path: file.path, envId: from });
    // One from before the window went, whose bytes are nowhere.
    if (!source) continue;
    coming?.stop.abort();
    change(sessionId, file.id, { path: null, sent: 0, problem: null });
    start(sessionId, file, source);
  }
}

/** Attaches a file that is on the chat's machine already. */
export function attachPath(sessionId: string, { name, path }: Pick<ProjectFile, "name" | "path">) {
  const picture = isPicture({ name, path });
  changeDraft(sessionId, ({ files }) => (files.some((file) => file.path === path) ? {} : { files: [...files, attachmentOf({ name, path, kind: picture ? "image" : "file" })] }));
}

/** Attaches files of the app. Those of another machine go to the chat's, and those that are on it already are as they are. */
export function attachPlaces(sessionId: string, things: readonly Carried[]) {
  const envId = envOfSession(sessionId);
  for (const thing of things) {
    if (thing.envId === envId) {
      attachPath(sessionId, { name: thing.name, path: thing.path });
      continue;
    }
    const { name, path, size } = thing;
    const made: Attachment = { ...attachmentOf({ name, path: "", size: size ?? 0, kind: isPicture({ name, path }) ? "image" : "file" }), path: null, sent: 0 };
    changeDraft(sessionId, ({ files }) => ({ files: [...files, made] }));
    start(sessionId, made, { envId: thing.envId, path });
  }
}

/** Whether its bytes are still here to try again: those of one from before the window went are not. */
export const canRetry = (id: string): boolean => going.has(id);

export function retryFile(sessionId: string, id: string) {
  const from = going.get(id)?.from;
  const { files, out } = draftOf(useDrafts.getState(), sessionId);
  const file = [...files, ...out.flatMap((message) => message.files)].find((one) => one.id === id);
  if (!from || !file) return;
  change(sessionId, id, { problem: null, sent: 0 });
  start(sessionId, file, from);
}

export function removeFile(sessionId: string, id: string) {
  going.get(id)?.stop.abort();
  going.delete(id);
  dropPreviews(draftOf(useDrafts.getState(), sessionId).files.filter((file) => file.id === id));
  changeDraft(sessionId, ({ files }) => ({ files: files.filter((file) => file.id !== id) }));
}

/** Where a file is on its chat's machine, once it is there. */
export async function pathOf({ id, name, path, problem }: Attachment): Promise<string> {
  const coming = going.get(id)?.done;
  if (path) return path;
  if (coming) return coming;
  throw new Error(`Could not attach ${name}.${problem ? ` ${problem}` : ""}`);
}
