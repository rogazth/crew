import type { AttachedFile } from "./blocks";

/**
 * What a composer holds before it is sent: the text, the files attached, and
 * the paths picked from the `@` menu that the file index does not hold, which
 * is what lets their chips draw and go with the message.
 */
export type Draft = { text: string; files: AttachedFile[]; picked: string[] };

export const NO_DRAFT: Draft = Object.freeze({ text: "", files: [], picked: [] }) as Draft;

/** Every draft's key starts with this. */
export const DRAFTS = "draft:";

/** A session's composer. The daemon deletes this key with the session. */
export const sessionDraftKey = (sessionId: string) => `${DRAFTS}session:${sessionId}`;

/** A workspace's start screen, Home's included. The daemon deletes this key with the workspace. */
export const startDraftKey = (workspaceId: string) => `${DRAFTS}start:${workspaceId}`;

/** The message a session was started with, while its first turn is not taken yet. */
export const FIRST = "first";

/** Where drafts are kept for good: the daemon's key and value store. Every call may reject. */
export type DraftStorage = {
  keys: (prefix: string) => Promise<string[]>;
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  delete: (key: string) => Promise<void>;
};

/**
 * Where a draft waits, written at once, until the storage has said it holds
 * it: what covers a daemon that is down, and a window that dies between a
 * keystroke and the write. It never throws.
 */
export type DraftJournal = {
  read: () => Array<[key: string, raw: string]>;
  set: (key: string, raw: string) => void;
  remove: (key: string) => void;
};

/** A message on its way; `seq` orders it among the others sent from this window. */
type Sending = Draft & { id: string; seq: number };

/**
 * The messages that came back to a composer so far, as the text they left at
 * the head of its draft, with the newest of them: the next one that returns
 * goes after them when it was sent later, so they read in the order sent.
 */
type Returned = { text: string; seq: number };

type Composer = { draft: Draft; returned: Returned | null };

type Entry = Composer & { sending: Sending[] };

/** A draft as it is stored: `at` is when it last changed, which is what orders two copies of it. */
type Stored = { text: string; files: AttachedFile[]; picked?: string[]; at: number };

type Write = { timer: ReturnType<typeof setTimeout> | null; running: boolean; again: boolean };

type Options = {
  storage: DraftStorage;
  journal: DraftJournal;
  /** How long a draft waits for the typing to pause before it is written. */
  delay?: number;
  /** How long a write that failed waits before it is tried again. */
  retry?: number;
  now?: () => number;
  id?: () => string;
};

/**
 * `back` put in front of `draft`: a message that did not go returns to the
 * composer ahead of whatever was written since.
 */
export function inFront(back: Draft, draft: Draft): Draft {
  const text = !draft.text.trim() ? back.text : back.text ? `${back.text}\n\n${draft.text}` : draft.text;
  const files = [...back.files, ...draft.files.filter((file) => !back.files.some((one) => one.path === file.path))];
  const picked = [...back.picked, ...draft.picked.filter((path) => !back.picked.includes(path))];
  return { text, files, picked };
}

function isFile(value: unknown): value is AttachedFile {
  if (!value || typeof value !== "object") return false;
  const file = value as Record<string, unknown>;
  return typeof file.name === "string" && typeof file.path === "string";
}

/** A stored draft read back. Anything that is not one is null, never thrown. */
export function parseDraft(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Stored> | null;
    if (!value || typeof value.text !== "string" || typeof value.at !== "number" || !Array.isArray(value.files)) return null;
    const picked = Array.isArray(value.picked) ? value.picked.filter((path): path is string => typeof path === "string") : [];
    return { text: value.text, files: value.files.filter(isFile), picked, at: value.at };
  } catch {
    return null;
  }
}

/** Nothing worth keeping: no words (spaces and line breaks are none) and no files. */
const isBlank = (draft: Pick<Draft, "text" | "files">) => draft.text.trim() === "" && draft.files.length === 0;

const BLANK: Stored = { text: "", files: [], at: 0 };

/**
 * A message that did not go, put back in a composer: after the ones that
 * returned before it when it was sent after them and their text still heads
 * the draft untouched, otherwise in front of everything. Either way ahead of
 * what was typed since, and oldest first.
 */
export function putBack(composer: Composer, message: Draft & { seq: number }): Composer {
  const { draft, returned } = composer;
  const rest = returned && draft.text.startsWith(returned.text) ? draft.text.slice(returned.text.length) : null;
  if (returned && rest !== null && message.seq > returned.seq && (rest === "" || rest.startsWith("\n\n"))) {
    const head = message.text ? `${returned.text}\n\n${message.text}` : returned.text;
    return {
      draft: {
        text: head + rest,
        files: [...draft.files, ...message.files.filter((file) => !draft.files.some((one) => one.path === file.path))],
        picked: [...draft.picked, ...message.picked.filter((path) => !draft.picked.includes(path))],
      },
      returned: { text: head, seq: message.seq },
    };
  }
  return { draft: inFront(message, draft), returned: message.text ? { text: message.text, seq: message.seq } : null };
}

/**
 * Every composer's draft, by key. Reads are answered from memory, at once.
 * A change lands in memory and in the journal as it is made, and in the
 * storage once the typing pauses; the journal's copy goes when the storage
 * has it. So from the keystroke on, the words are somewhere that outlives the
 * window.
 *
 * Sending does not destroy them either: `send` empties the composer and keeps
 * the message as one on its way, still stored, until `sent` says the daemon
 * took it or `giveBack` returns it to the composer.
 */
export function createDrafts({ storage, journal, delay = 400, retry = 2000, now = Date.now, id = () => crypto.randomUUID() }: Options) {
  const entries = new Map<string, Entry>();
  /** When each key last changed. */
  const stamps = new Map<string, number>();
  /** Keys changed in this window: what the storage holds for them is older, and never replaces them. */
  const touched = new Set<string>();
  /** Keys whose journal copy the storage has not been asked about yet, with when each was written. */
  const journaled = new Map<string, number>();
  /** Keys read back from before this window, whose files nobody has looked for yet. */
  const restored = new Set<string>();
  /** Keys whose session or workspace was deleted: nothing is written under them again. */
  const gone = new Set<string>();
  const writes = new Map<string, Write>();
  const listeners = new Set<() => void>();
  /** Keys with a write held back until the storage has been read: writing first would bury what it holds. */
  const early = new Set<string>();
  let hydrated = false;
  let hydrating: Promise<void> | null = null;
  let sends = 0;

  // A journal that throws (no room for a very large paste, storage switched off) costs its cover and nothing else.
  const journalSet = (key: string, raw: string) => {
    try {
      journal.set(key, raw);
    } catch {
      // The storage still gets the draft.
    }
  };
  const journalRemove = (key: string) => {
    try {
      journal.remove(key);
    } catch {
      // Left behind, it is read as older than the storage's at the next boot.
    }
  };
  const journalRead = () => {
    try {
      return journal.read();
    } catch {
      return [];
    }
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  /** What the storage holds for an entry: the messages on their way, oldest first, then the composer's. */
  const storedOf = (key: string): Stored => {
    const entry = entries.get(key);
    // As the composer would read if each of them came back: the order a reload restores is the order a failure does.
    let composer: Composer = { draft: entry?.draft ?? NO_DRAFT, returned: entry?.returned ?? null };
    for (const message of entry?.sending ?? []) composer = putBack(composer, message);
    const whole = composer.draft;
    // A path picked and then deleted from the text is not worth keeping.
    const picked = whole.picked.filter((path) => whole.text.includes(`@${path}`));
    return { text: whole.text, files: whole.files, ...(picked.length > 0 ? { picked } : {}), at: stamps.get(key) ?? 0 };
  };

  const keep = (key: string, stored: Stored) => {
    stamps.set(key, stored.at);
    if (isBlank(stored)) {
      entries.delete(key);
      restored.delete(key);
      return;
    }
    entries.set(key, { draft: { text: stored.text, files: stored.files, picked: stored.picked ?? [] }, returned: null, sending: [] });
    restored.add(key);
  };

  // What the last window wrote and never heard back about is here before anything is drawn.
  for (const [key, raw] of journalRead()) {
    const stored = parseDraft(raw);
    if (!stored) {
      journalRemove(key);
      continue;
    }
    keep(key, stored);
    journaled.set(key, stored.at);
  }

  const writeOf = (key: string): Write => {
    let write = writes.get(key);
    if (!write) writes.set(key, (write = { timer: null, running: false, again: false }));
    return write;
  };

  const cancel = (key: string) => {
    const write = writes.get(key);
    if (write && write.timer !== null) clearTimeout(write.timer);
    if (write) write.timer = null;
  };

  const later = (key: string, after: number) => {
    cancel(key);
    writeOf(key).timer = setTimeout(() => push(key), after);
  };

  /** Writes a key to the storage now, as it stands; one write per key at a time, so they land in order. */
  function push(key: string) {
    const write = writeOf(key);
    cancel(key);
    // Until the storage has been read, only the journal holds the change. A deleted key has nothing to bury.
    if (!hydrated && !gone.has(key)) {
      early.add(key);
      return;
    }
    if (write.running) {
      write.again = true;
      return;
    }
    // A deleted key is only ever deleted, whatever a composer still on screen holds for it.
    const stored = gone.has(key) ? BLANK : storedOf(key);
    write.running = true;
    (isBlank(stored) ? storage.delete(key) : storage.set(key, JSON.stringify(stored))).then(
      () => settle(key, stored.at, true),
      () => settle(key, stored.at, false),
    );
  }

  function settle(key: string, at: number, held: boolean) {
    const write = writeOf(key);
    write.running = false;
    // The storage holds what the journal was covering for, unless it changed again meanwhile.
    if (held && stamps.get(key) === at) {
      journalRemove(key);
      journaled.delete(key);
    }
    if (write.again) {
      write.again = false;
      push(key);
    } else if (!held && write.timer === null) later(key, retry);
    else if (write.timer === null) writes.delete(key);
  }

  /** A key changed: the journal has it before this returns, and the storage soon, or `now`. */
  const changed = (key: string, at: "soon" | "now" = "soon") => {
    const entry = entries.get(key);
    if (entry && entry.draft.text === "" && entry.draft.files.length === 0 && entry.sending.length === 0) entries.delete(key);
    // A composer still on screen for a deleted session keeps working, and leaves nothing behind.
    if (gone.has(key)) return notify();
    // Always later than the copy before it, even within one tick of the clock.
    stamps.set(key, Math.max(now(), (stamps.get(key) ?? 0) + 1));
    touched.add(key);
    const stored = storedOf(key);
    journalSet(key, JSON.stringify(stored));
    notify();
    // An emptied draft leaves the storage at once: its row is what tells the daemon a session is worth keeping.
    if (at === "now" || isBlank(stored)) push(key);
    else later(key, delay);
  };

  const entryOf = (key: string): Entry => {
    let entry = entries.get(key);
    if (!entry) entries.set(key, (entry = { draft: NO_DRAFT, returned: null, sending: [] }));
    return entry;
  };

  /** What the composer at `key` holds. The same object until it changes. */
  const read = (key: string): Draft => entries.get(key)?.draft ?? NO_DRAFT;

  /** Whether anything is kept at `key`: words or files in the composer, or a message on its way. Spaces alone are nothing. */
  const holds = (key: string): boolean => {
    const entry = entries.get(key);
    return entry !== undefined && (entry.sending.length > 0 || !isBlank(entry.draft));
  };

  const write = (key: string, change: Partial<Draft>) => {
    const before = read(key);
    const next = { ...before, ...change };
    if (next.text === before.text && next.files === before.files && next.picked === before.picked) return;
    entryOf(key).draft = next;
    changed(key);
  };

  return {
    read,
    holds,
    write,

    /** Called with every change to any draft. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /**
     * Takes what the composer holds, to send it: the composer is empty, and
     * the message stays stored under the id this returns until `sent` or
     * `giveBack` is called with it.
     */
    send(key: string): string {
      const entry = entryOf(key);
      const message = { ...entry.draft, text: entry.draft.text.trim(), id: id(), seq: (sends += 1) };
      entry.sending = [...entry.sending, message];
      entry.draft = NO_DRAFT;
      entry.returned = null;
      changed(key);
      return message.id;
    },

    /** The daemon took the message, or the user dropped it: nothing of it is kept. */
    sent(key: string, message: string) {
      const entry = entries.get(key);
      if (!entry?.sending.some((one) => one.id === message)) return;
      entry.sending = entry.sending.filter((one) => one.id !== message);
      changed(key, "now");
    },

    /**
     * The message did not go: it is the composer's again, in front of what was
     * written since, and after the ones sent before it that came back too.
     * `files` is what it carries now, when that grew on the way.
     */
    giveBack(key: string, message: string, files?: AttachedFile[]) {
      const entry = entries.get(key);
      const back = entry?.sending.find((one) => one.id === message);
      if (!entry || !back) return;
      entry.sending = entry.sending.filter((one) => one.id !== message);
      const composer = putBack(entry, files ? { ...back, files } : back);
      entry.draft = composer.draft;
      entry.returned = composer.returned;
      changed(key);
    },

    /**
     * A message on its way becomes another key's, as `as`: what the start
     * screen sent is the new session's from the moment the session exists.
     * `files` is what it carries there, when they were sent to its machine.
     */
    handOver(from: string, message: string, to: string, as: string = message, files?: AttachedFile[]) {
      const entry = entries.get(from);
      const moved = entry?.sending.find((one) => one.id === message);
      if (!entry || !moved) return;
      const target = entryOf(to);
      target.sending = [...target.sending.filter((one) => one.id !== as), { ...moved, ...(files ? { files } : {}), id: as }];
      changed(to, "now");
      entry.sending = entry.sending.filter((one) => one.id !== message);
      changed(from, "now");
    },

    /**
     * The session or the workspace was deleted: so is what was being written
     * to it, here, in the journal and in the storage. A write that was waiting
     * is dropped, one already on its way is deleted behind, and nothing is
     * written under the key again, so no copy outlives what it was for.
     */
    forget(key: string) {
      gone.add(key);
      cancel(key);
      const held = entries.delete(key);
      restored.delete(key);
      stamps.delete(key);
      early.delete(key);
      journalRemove(key);
      journaled.delete(key);
      if (held) notify();
      // The daemon drops its own sessions' drafts; one of another machine's is only this window's to drop.
      push(key);
    },

    /** Writes whatever still waits for the typing to pause. */
    flush() {
      for (const [key, pending] of writes) if (pending.timer !== null) push(key);
    },

    /**
     * Reads what the storage holds, once, as the window starts; it rejects
     * when the storage cannot be read, and is then asked again. Until it has
     * answered nothing is written to the storage, so what it holds is never
     * buried unread. A journal copy newer than the storage's is written to
     * it; an older one is dropped. A composer nobody typed in yet takes the
     * stored draft; one typed in meanwhile keeps what was typed, with the
     * stored draft in front of it.
     */
    hydrate(): Promise<void> {
      if (hydrated) return Promise.resolve();
      hydrating ??= (async () => {
        const held = new Set(await storage.keys(DRAFTS));
        const read = await Promise.all(
          [...new Set([...held, ...journaled.keys()])].map(async (key) => [key, held.has(key) ? parseDraft(await storage.get(key)) : null] as const),
        );
        let news = false;
        for (const [key, stored] of read) {
          if (gone.has(key)) continue;
          const waiting = journaled.get(key);
          // Never confirmed, and newer: the journal's copy, and whatever was typed on it since, is the draft.
          if (waiting !== undefined && waiting > (stored?.at ?? -1)) {
            early.add(key);
            continue;
          }
          if (waiting !== undefined && !touched.has(key)) {
            journalRemove(key);
            journaled.delete(key);
          }
          if (touched.has(key)) {
            // Typed before the stored draft could be shown: both are kept, the stored one first.
            if (waiting === undefined && stored && !isBlank(stored)) {
              const entry = entryOf(key);
              entry.draft = inFront({ text: stored.text, files: stored.files, picked: stored.picked ?? [] }, entry.draft);
              entry.returned = null;
              changed(key);
            }
            continue;
          }
          if (stored) keep(key, stored);
          else entries.delete(key);
          news = true;
        }
        hydrated = true;
        for (const key of [...early]) {
          early.delete(key);
          push(key);
        }
        if (news) notify();
      })().finally(() => {
        hydrating = null;
      });
      return hydrating;
    },

    /**
     * Drops the files of a draft read back from before this window that are
     * no longer there, quietly; asked once per draft. A file `exists` cannot
     * answer for stays.
     */
    async checkFiles(key: string, exists: (path: string) => Promise<boolean>): Promise<void> {
      if (!restored.delete(key)) return;
      const { files } = read(key);
      if (files.length === 0) return;
      const found = await Promise.all(files.map((file) => exists(file.path).catch(() => null)));
      // Nobody could answer for one of them: it stays, and is looked for again next time.
      if (found.includes(null) && !gone.has(key)) restored.add(key);
      const missing = new Set(files.filter((_, index) => found[index] === false).map((file) => file.path));
      if (missing.size === 0) return;
      const kept = read(key).files.filter((file) => !missing.has(file.path));
      if (kept.length !== read(key).files.length) write(key, { files: kept });
    },
  };
}

export type Drafts = ReturnType<typeof createDrafts>;
