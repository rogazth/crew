import { fileKey, type FileKey } from "./fileKey";
import { isDirty, type TextFile } from "./textFile";
import type { Tab } from "./types";

/**
 * Every file's unsaved edits, wherever they sit: under the editor on screen,
 * or kept after its tab went away. Whatever closes a tab reads it at once, and
 * a close that discards them drops them here and from every editor that keeps
 * a copy of its own (document, undo history, place in the file).
 */
const held = new Map<FileKey, TextFile>();
const listeners = new Set<(key: FileKey) => void>();

export type FileTab = Extract<Tab, { kind: "file" }>;

/** The edits a file holds against its disk, if any. */
export const unsavedEdits = (key: FileKey): TextFile | undefined => held.get(key);

/** What the file's editor holds now; a file with nothing unsaved is forgotten. */
export function holdEdits(key: FileKey, file: TextFile): void {
  if (isDirty(file)) held.set(key, file);
  else held.delete(key);
}

/** A close gave the file's edits up: it opens again as the disk has it. */
export function discardEdits(key: FileKey): void {
  held.delete(key);
  for (const listener of listeners) listener(key);
}

/** Called with each file whose edits are discarded. Returns the unsubscribe. */
export function onDiscard(listener: (key: FileKey) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The file tabs among `tabs`, a strip of a workspace on `envId`, that closing would lose edits of. */
export function unsavedTabs(tabs: Tab[], envId: string): FileTab[] {
  return tabs.filter((tab): tab is FileTab => tab.kind === "file" && held.has(fileKey(envId, tab.path)));
}

/** How a prompt names a file: the last part of its path. */
export const fileName = (tab: FileTab) => tab.relative.split("/").pop() ?? tab.relative;
