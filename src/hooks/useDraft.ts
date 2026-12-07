import { useCallback, useEffect, useSyncExternalStore } from "react";
import * as api from "../lib/api";
import type { AttachedFile } from "../lib/blocks";
import { client } from "../lib/client";
import { createDrafts, type DraftJournal } from "../lib/drafts";

/** The journal's items in this window's localStorage, one per draft that the daemon has not confirmed yet. */
const JOURNAL = "crew-draft:";

/** Storage that is switched off, or full, loses the journal and nothing else: the daemon still gets the draft. */
const windowJournal: DraftJournal = {
  read() {
    try {
      const found: Array<[string, string]> = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const item = localStorage.key(index);
        const raw = item?.startsWith(JOURNAL) ? localStorage.getItem(item) : null;
        if (item && raw !== null) found.push([item.slice(JOURNAL.length), raw]);
      }
      return found;
    } catch {
      return [];
    }
  },
  set(key, raw) {
    try {
      localStorage.setItem(JOURNAL + key, raw);
    } catch {
      // No room, or no storage.
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(JOURNAL + key);
    } catch {
      // Nothing to remove it from.
    }
  },
};

/**
 * What every composer of this window holds, kept in this Mac's daemon so a
 * reload, a crash or a closed tab brings it back where it was written.
 */
export const drafts = createDrafts({
  storage: { keys: api.stateKeys, get: api.stateGet, set: api.stateSet, delete: api.stateDelete },
  journal: windowJournal,
});

/**
 * Reads the stored drafts, and writes the waiting ones when the page is about to go. Once, at boot.
 * A daemon that cannot be read yet is asked again until it answers: nothing is written to it before
 * that, so what it holds is still there to show.
 */
export function bootDrafts() {
  const hydrate = () => {
    drafts.hydrate().catch(() => window.setTimeout(hydrate, 2000));
  };
  hydrate();
  window.addEventListener("pagehide", () => drafts.flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") drafts.flush();
  });
}

/**
 * The draft of the composer at `key`, and the ways to change it. Two
 * composers on one key show the same draft. `env` is the machine its files
 * are on: one read back from an earlier run loses the files no longer there.
 */
export function useDraft(key: string, env: string) {
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(key));
  const setText = useCallback((text: string) => drafts.write(key, { text }), [key]);
  const setFiles = useCallback(
    (change: (files: AttachedFile[]) => AttachedFile[]) => drafts.write(key, { files: change(drafts.read(key).files) }),
    [key],
  );
  /** A path picked from the `@` menu, as the text names it. */
  const pick = useCallback(
    (path: string) => {
      const { picked } = drafts.read(key);
      if (!picked.includes(path)) drafts.write(key, { picked: [...picked, path] });
    },
    [key],
  );
  useEffect(() => {
    void drafts.checkFiles(key, (path) => client.request<boolean>("path_exists", { path }, env));
    // `draft` is here for the one that arrives after the composer is on screen.
  }, [key, env, draft]);
  return { text: draft.text, files: draft.files, picked: draft.picked, setText, setFiles, pick };
}
