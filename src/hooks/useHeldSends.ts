import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { attachedFrom } from "../lib/attachments";
import type { AttachedFile, Block } from "../lib/blocks";
import { useUploads, type Upload } from "./useUploads";

/**
 * A message sent while its files were still uploading. It waits here, drawn at
 * the transcript's foot, and goes to the agent once the last of them lands.
 */
type Held<T> = {
  id: string;
  /** What the user wrote: the bubble shows it, and the composer gets it back if an upload fails. */
  draft: string;
  /** What it carries so far: the files it was sent with, then each upload as it lands. */
  files: AttachedFile[];
  /** Its uploads still running. */
  uploads: number[];
  at: number;
  /** How it goes when it goes. */
  payload: T;
};

const NO_HELD_UPLOADS: ReadonlyMap<string, Upload[]> = new Map();

/** A held message's block id: `queued-` so the transcript draws it with the queue and no turn counts it as its own. */
const HELD = "queued-upload-";

export function heldIdOf(block: Pick<Block, "id">): string | null {
  return block.id.startsWith(HELD) ? block.id.slice(HELD.length) : null;
}

type Options<T> = {
  /** Finished uploads nobody sent yet: the composer's. */
  addPaths: (paths: string[]) => void;
  /**
   * A held message will not go: an upload of it failed, or its chat closed while it waited. What it said
   * and carried goes back to the composer.
   */
  restore: (draft: string, files: AttachedFile[], payload: T) => void;
  /** The user dropped a held message. */
  dropped?: (payload: T) => void;
  /** Hands a message to the agent; the next one waits for this to resolve, so they arrive in order. */
  deliver: (payload: T, files: AttachedFile[]) => Promise<unknown>;
  /** Nothing is delivered until the session can take it. */
  ready: boolean;
};

/**
 * The composer's uploads, and the messages sent before theirs finished. A
 * message sent while an upload runs takes that upload with it, and so does
 * every message after it until it has gone: they go in the order they were
 * sent. One whose upload fails goes back to the composer, with the failure.
 */
export function useHeldSends<T>({ addPaths, restore, dropped, deliver, ready }: Options<T>) {
  const [held, setHeldState] = useState<Held<T>[]>([]);
  /** The held messages as of the last change, not the last render: an upload can land and another fail between two. */
  const heldNow = useRef<Held<T>[]>([]);
  const setHeld = useCallback((change: (prev: Held<T>[]) => Held<T>[]) => {
    heldNow.current = change(heldNow.current);
    setHeldState(heldNow.current);
  }, []);
  /** Which held message each running upload belongs to: read by callbacks that cannot wait for a render. */
  const owners = useRef(new Map<number, string>());
  const latest = useRef({ addPaths, restore, dropped, deliver });
  useEffect(() => {
    latest.current = { addPaths, restore, dropped, deliver };
  });
  // A chat that closes takes its held messages with it: they go back to the composer rather than nowhere.
  // Their uploads still running are the composer's again too: what lands later goes to its draft.
  useEffect(() => {
    const owned = owners.current;
    return () => {
      for (const message of heldNow.current) latest.current.restore(message.draft, message.files, message.payload);
      heldNow.current = [];
      owned.clear();
    };
  }, []);

  const onDone = useCallback((paths: string[], upload: number) => {
    const owner = owners.current.get(upload);
    if (!owner) return latest.current.addPaths(paths);
    owners.current.delete(upload);
    setHeld((prev) =>
      prev.map((message) =>
        message.id === owner
          ? { ...message, uploads: message.uploads.filter((id) => id !== upload), files: [...message.files, ...paths.map((path) => attachedFrom(path))] }
          : message,
      ),
    );
  }, [setHeld]);

  const onFail = useCallback((upload: number) => {
    const owner = owners.current.get(upload);
    if (!owner) return;
    const message = heldNow.current.find((one) => one.id === owner);
    // Its other uploads are the composer's again, as the failed one is.
    for (const [id, of] of owners.current) if (of === owner) owners.current.delete(id);
    setHeld((prev) => prev.filter((one) => one.id !== owner));
    if (message) latest.current.restore(message.draft, message.files, message.payload);
  }, [setHeld]);

  const { uploads: all, start, dismiss, active } = useUploads({ onDone, onFail });

  /** Sends `draft` once its uploads have landed: every upload still running in the composer becomes its own,
   *  unless it goes `alone`, which only takes its place in the line. */
  const hold = useCallback(
    (draft: string, files: AttachedFile[], payload: T, options: { alone?: boolean } = {}) => {
      const id = crypto.randomUUID();
      // The ones still running at this moment: one that landed a moment ago is already in `files`.
      const taken = options.alone ? [] : active().filter((upload) => !owners.current.has(upload));
      for (const upload of taken) owners.current.set(upload, id);
      setHeld((prev) => [...prev, { id, draft, files, uploads: taken, at: Date.now(), payload }]);
    },
    [active, setHeld],
  );

  /** Drops a held message, and cancels what it still uploads. */
  const cancel = useCallback(
    (id: string) => {
      for (const [upload, of] of [...owners.current]) {
        if (of !== id) continue;
        owners.current.delete(upload);
        dismiss(upload);
      }
      const message = heldNow.current.find((one) => one.id === id);
      if (message) latest.current.dropped?.(message.payload);
      setHeld((prev) => prev.filter((one) => one.id !== id));
    },
    [dismiss, setHeld],
  );

  // The messages at the head whose files have all landed go, one after another.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const gone = useRef(new Set<string>());
  useEffect(() => {
    if (!ready) return;
    const going: Held<T>[] = [];
    for (const message of held) {
      if (message.uploads.length > 0) break;
      if (!gone.current.has(message.id)) going.push(message);
    }
    if (going.length === 0) return;
    for (const message of going) {
      gone.current.add(message.id);
      chain.current = chain.current.then(() => latest.current.deliver(message.payload, message.files)).catch(() => undefined);
    }
    const ids = new Set(going.map((message) => message.id));
    // The messages just handed over leave the foot of the transcript.
    setHeld((prev) => prev.filter((message) => !ids.has(message.id)));
  }, [held, ready, setHeld]);

  const owned = useMemo(() => new Set(held.flatMap((message) => message.uploads)), [held]);
  const uploads = useMemo(() => all.filter((upload) => !owned.has(upload.id)), [all, owned]);
  const blocks = useMemo<Block[]>(
    () =>
      held.map((message) => ({
        id: `${HELD}${message.id}`,
        role: "user",
        text: message.draft,
        at: message.at,
        streaming: true,
        ...(message.files.length > 0 ? { files: message.files } : {}),
      })),
    [held],
  );
  const heldUploads = useMemo(() => {
    const map = new Map<string, Upload[]>();
    // Nothing held: the same empty map every time, so progress in the composer leaves the queue alone.
    if (held.length === 0) return NO_HELD_UPLOADS;
    for (const message of held) map.set(message.id, all.filter((upload) => message.uploads.includes(upload.id)));
    return map;
  }, [all, held]);

  return {
    /** The composer's own uploads: what no held message has taken. */
    uploads,
    start,
    dismiss,
    /** An upload of the composer's is still running. */
    uploading: uploads.some((upload) => upload.error === undefined),
    /** A message is waiting: whatever is sent next goes behind it. */
    holding: held.length > 0,
    hold,
    cancel,
    /** The held messages, as the queued blocks the transcript draws. */
    blocks,
    /** What each held message still uploads. */
    heldUploads,
  };
}
