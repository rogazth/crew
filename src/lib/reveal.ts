import type { FileKey } from "./fileKey";

/**
 * Where to take the reader in a file: a search result's match. `line` is
 * one-based and `from`/`to` count UTF-16 units in it, as the daemon sends them.
 */
export type Reveal = { line: number; from: number; to: number };

const pending = new Map<FileKey, Reveal>();
const listeners = new Set<(file: FileKey) => void>();

/**
 * Asked before the tab opens: an editor that mounts for it takes the spot, and
 * one already on screen hears about it.
 */
export function requestReveal(file: FileKey, at: Reveal): void {
  pending.set(file, at);
  for (const listener of listeners) listener(file);
}

/**
 * The spot waiting for `file`. Forgotten a frame later, not now: a remount in
 * the same tick (StrictMode) has to find it too.
 */
export function pendingReveal(file: FileKey): Reveal | undefined {
  const at = pending.get(file);
  if (at) {
    requestAnimationFrame(() => {
      if (pending.get(file) === at) pending.delete(file);
    });
  }
  return at;
}

/** Calls `cb` with the spot each time one is asked for `file`. */
export function onReveal(file: FileKey, cb: (at: Reveal) => void): () => void {
  const listener = (asked: FileKey) => {
    if (asked !== file) return;
    const at = pendingReveal(file);
    if (at) cb(at);
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
