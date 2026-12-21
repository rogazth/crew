import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { FileKey } from "../lib/fileKey";

export type NoteMode = "read" | "edit";

/**
 * Whether each open note is being read or edited. A note opens to read, an
 * empty one to write in; the choice holds while the app runs, so a tab that
 * comes back is as it was left.
 */
const modes = new Map<FileKey, NoteMode>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `empty` is null until the note's text has loaded. */
export function useNoteMode(key: FileKey, empty: boolean | null) {
  const mode = useSyncExternalStore(subscribe, () => modes.get(key) ?? (empty ? "edit" : "read"));
  // Settled once the text is known: a note typed into stays in editing as it saves.
  useEffect(() => {
    if (empty !== null && !modes.has(key)) modes.set(key, empty ? "edit" : "read");
  }, [key, empty]);
  const toggle = useCallback(() => {
    modes.set(key, mode === "read" ? "edit" : "read");
    for (const listener of listeners) listener();
  }, [key, mode]);
  return [mode, toggle] as const;
}
