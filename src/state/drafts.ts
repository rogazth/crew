import { create } from "zustand";
import type { AttachedFile } from "../lib/blocks";
import { client } from "../lib/client";
import { follow, type Mention } from "../lib/composing";
import type { Extra } from "../lib/extras";
import { onSessionsGone } from "./sessions";

/** A file that goes with a message. It has no path until it is on the chat's machine. */
export type Attachment = {
  id: string;
  name: string;
  kind: "image" | "file";
  size: number;
  path: string | null;
  /** How much of it has got there. */
  sent: number;
  /** Why it did not. */
  problem: string | null;
  /** A picture that is here already, to show meanwhile. */
  preview?: string;
  /** What was picked, while this window lives: its chat may be made again on another machine. */
  bytes?: File;
};

/** A message on its way. It is kept with the draft, so one that nobody answered for goes again. */
export type Outgoing = {
  /** One id a message, however many times it is tried: crewd takes it once. */
  nonce: string;
  text: string;
  files: readonly Attachment[];
  named: readonly Mention[];
  /** When it was sent. */
  at: number;
  /** Why it did not go. */
  problem: string | null;
  /** crewd has it. */
  taken: boolean;
  /** The letter it became. */
  letterId?: string;
  /** What the person had said last when it was sent: this one shows in the chat after it. */
  after: string | null;
  /** It was sent while the agent worked. */
  during?: boolean;
  /** It is for once the answer ends, and does not go into it. */
  waits?: boolean;
  /** What was in the field, when that is not `text` letter by letter: it is what comes back to it. */
  wrote?: Wrote;
};

/** What was written, apart from its files. `extras`: what goes with the words and is not in them. */
export type Wrote = { text: string; named: readonly Mention[]; extras?: readonly Extra[] };

/** `named`: who was picked by name in the words. */
export type Draft = Wrote & { files: readonly Attachment[]; out: readonly Outgoing[] };
type Written = Omit<Draft, "out">;

export const BLANK: Written = { text: "", files: [], named: [], extras: [] };
export const NO_DRAFT: Draft = { ...BLANK, out: [] };

/** What is written to each chat and not sent. */
export const useDrafts = create<Record<string, Draft>>()(() => ({}));
export const draftOf = (state: Record<string, Draft>, sessionId: string): Draft => state[sessionId] ?? NO_DRAFT;
const isWordless = ({ text, files }: Pick<Draft, "text" | "files">): boolean => files.length === 0 && text.trim() === "";
export const isBlank = (draft: Pick<Draft, "text" | "files" | "extras">): boolean => isWordless(draft) && !draft.extras?.length;
/** What is only quoted says nothing yet. */
export const canSend = (draft: Pick<Draft, "text" | "files" | "extras">): boolean => !isWordless(draft) || draft.extras?.some(({ kind }) => kind === "paste") === true;

/** A file with no path was still going when the window went, and its bytes went with it. */
type KeptFile = Omit<AttachedFile, "path"> & { path?: string };
type KeptWords = { text: string; files: KeptFile[]; named: Mention[]; extras?: Extra[]; at: number };
type KeptOut = KeptWords & Pick<Outgoing, "nonce" | "after" | "wrote" | "waits">;
/** What is kept of a chat: what is in its field, and `out`, the messages crewd has not said it has. */
type Kept = KeptWords & { out: KeptOut[] };

/** crewd deletes it with the session, and keeps a session nobody has talked to while it has one. */
const keyOf = (sessionId: string) => `draft:session:${sessionId}`;
/** What crewd has not said it holds: this window may be closing, or crewd be away. */
const hereOf = (sessionId: string) => `crew-draft:${sessionId}`;

/** How long the typing rests before a draft is kept. */
const REST_MS = 400;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** What was written here and crewd has not said it holds. */
const unkept = new Set<string>();
const saving = new Map<string, Promise<unknown>>();
/** The first reading of each draft: until it is done, nothing else is known of it. */
const opened = new Map<string, Promise<Outgoing[]>>();
const gone = new Set<string>();

const keptFiles = (files: readonly Attachment[]): KeptFile[] => files.map(({ name, kind, size, path }) => ({ name, kind, size, ...(path !== null && { path }) }));

export function keptOf({ text, files, named, extras = [], out }: Draft, at: number): Kept {
  const words = (one: Written) => ({ text: one.text, files: keptFiles(one.files), named: [...one.named], ...(one.extras?.length && { extras: [...one.extras] }) });
  return {
    // Blank words are none.
    ...words({ text: text.trim() ? text : "", files, named: text.trim() ? named : [], extras }),
    at,
    out: out.filter((message) => !message.taken).map((message) => ({ ...words(message), at: message.at, nonce: message.nonce, after: message.after, ...(message.waits && { waits: true }), ...(message.wrote && { wrote: message.wrote }) })),
  };
}

export function parseKept(raw: string | null | undefined): Kept | null {
  const list = <T>(value: unknown, holds: (one: T) => boolean): T[] => (Array.isArray(value) ? value.filter((one) => typeof one === "object" && one !== null && holds(one)) : []);
  const extrasOf = (extras: unknown) => {
    const held = list<Extra>(extras, (one) => typeof one.id === "string" && typeof one.text === "string" && (one.kind === "quote" || one.kind === "paste"));
    return held.length > 0 ? { extras: held } : {};
  };
  const words = ({ text, files, named, extras, at }: KeptWords): KeptWords => ({
    text,
    at,
    ...extrasOf(extras),
    files: list<KeptFile>(files, ({ name, path }) => typeof name === "string" && (path === undefined || typeof path === "string")),
    named: list<Mention>(named, (one) => typeof one.id === "string" && typeof one.name === "string" && typeof one.at === "number"),
  });
  const holds = ({ text, at }: KeptWords) => typeof text === "string" && typeof at === "number";
  try {
    const kept = JSON.parse(raw ?? "null") as Kept | null;
    if (!kept || !holds(kept)) return null;
    // One from before messages were kept apart has none.
    return { ...words(kept), out: list<KeptOut>(kept.out, (one) => holds(one) && typeof one.nonce === "string").map((one) => ({ ...words(one), nonce: one.nonce, after: one.after ?? null, ...(one.waits === true && { waits: true }), ...(typeof one.wrote?.text === "string" && { wrote: { text: one.wrote.text, named: list<Mention>(one.wrote.named, (who) => typeof who.at === "number"), ...extrasOf(one.wrote.extras) } }) })) };
  } catch {
    return null;
  }
}

export const attachmentOf = ({ name, path, size = 0, kind = "file" }: AttachedFile): Attachment => ({ id: crypto.randomUUID(), name, path, size, kind, sent: size, problem: null });

/** One that is not where its message needs it is there to be seen, and not sent without a word. */
const backOf = ({ path, ...file }: KeptFile): Attachment => ({ ...attachmentOf({ ...file, path: path ?? "" }), ...(path === undefined && { path: null, sent: 0, problem: "The window closed before it was attached. Attach it again" }) });
const writtenOf = ({ text, files, named, extras = [] }: KeptWords): Written => ({ text, files: files.map(backOf), named, extras });

/** Lets go of the pictures that were shown from here. */
export function dropPreviews(files: readonly Attachment[]) {
  for (const { preview } of files) if (preview) URL.revokeObjectURL(preview);
}

/** Changes a draft, and keeps it once the typing rests. */
export function changeDraft(sessionId: string, change: (draft: Draft) => Partial<Draft>) {
  const before = draftOf(useDrafts.getState(), sessionId);
  const changes = change(before);
  // Whoever is named stays where the words went.
  const next = { ...before, ...(changes.text !== undefined && { named: follow(before.named, before.text, changes.text) }), ...changes };
  useDrafts.setState({ [sessionId]: next });
  if (gone.has(sessionId)) return;
  unkept.add(sessionId);
  clearTimeout(timers.get(sessionId));
  // An empty one goes at once: while it is there, the session looks like one that is worth keeping.
  timers.set(sessionId, setTimeout(() => save(sessionId), isBlank(next) && next.out.length === 0 ? 0 : REST_MS));
}

/** Puts something back in the field, ahead of what was written since. */
export function putBack(sessionId: string, back: Written) {
  changeDraft(sessionId, ({ text, files, named, extras = [] }) => {
    const both = [back.text, text].filter((part) => part.trim()).join("\n\n");
    return {
      text: both,
      named: [...(back.text.trim() ? back.named : []), ...follow(named, text, both)],
      files: [...back.files, ...files.filter((file) => !back.files.some((one) => one.path !== null && one.path === file.path))],
      extras: [...(back.extras ?? []), ...extras.filter(({ id }) => !back.extras?.some((one) => one.id === id))],
    };
  });
}

/** What this window last knew crewd to hold of each draft: anything else is another window's. */
const known = new Map<string, string | null>();
/** Tells the other windows that a draft is another. */
let others: BroadcastChannel | null = null;

function save(sessionId: string) {
  timers.delete(sessionId);
  // One at a time, so the last one written is the one that stays.
  const turn = (saving.get(sessionId) ?? Promise.resolve()).then(async () => {
    const kept = keptOf(draftOf(useDrafts.getState(), sessionId), Date.now());
    const key = keyOf(sessionId);
    const value = kept.text || kept.files.length > 0 || kept.out.length > 0 ? JSON.stringify(kept) : null;
    try {
      await (value === null ? client.request("state_delete", { key }) : client.request("state_set", { key, value }));
      localStorage.removeItem(hereOf(sessionId));
      if (!timers.has(sessionId)) unkept.delete(sessionId);
      known.set(sessionId, value);
      others?.postMessage(sessionId);
    } catch {
      if (!gone.has(sessionId)) keepHere(sessionId, kept);
    }
  });
  saving.set(sessionId, turn);
}

function keepHere(sessionId: string, kept: Kept) {
  try {
    localStorage.setItem(hereOf(sessionId), JSON.stringify(kept));
  } catch {
    // No room for it: it is still in the field.
  }
}

/** The drafts this window could not hand to crewd the last time. */
export const keptHere = (): string[] => Object.keys(localStorage).flatMap((key) => (key.startsWith(hereOf("")) ? key.slice(hereOf("").length) : []));

/** Brings back what was being written to a chat the last time the window was open. Answers the messages that were on their way then, which nobody knows if they got there. */
export async function openDraft(sessionId: string): Promise<Outgoing[]> {
  listen();
  if (opened.has(sessionId)) {
    await lookOnce(sessionId, () => refreshDraft(sessionId));
    return [];
  }
  const first = readKept(sessionId);
  opened.set(sessionId, first);
  void lookOnce(sessionId, () => first);
  return first;
}

const looks = new Map<string, Promise<unknown>>();
/** A chat that opens and its field that takes the keys look for its draft at the same time: that is one look. */
async function lookOnce(sessionId: string, read: () => Promise<unknown>) {
  const look = looks.get(sessionId) ?? read().finally(() => looks.delete(sessionId));
  looks.set(sessionId, look);
  await look;
}

async function readKept(sessionId: string): Promise<Outgoing[]> {
  const here = parseKept(localStorage.getItem(hereOf(sessionId)));
  const raw = await client.request<string | null>("state_get", { key: keyOf(sessionId) }).catch(() => undefined);
  if (raw === undefined) opened.delete(sessionId);
  else known.set(sessionId, raw);
  const held = parseKept(raw);
  const kept = here && here.at > (held?.at ?? 0) ? here : held;
  if (!kept || gone.has(sessionId)) return [];
  localStorage.removeItem(hereOf(sessionId));
  putBack(sessionId, writtenOf(kept));
  const back = kept.out.map((one): Outgoing => ({ ...writtenOf(one), nonce: one.nonce, after: one.after, at: one.at, problem: null, taken: false, ...(one.waits && { waits: true }), ...(one.wrote && { wrote: one.wrote }) }));
  changeDraft(sessionId, ({ out }) => ({ out: [...back, ...out] }));
  return back;
}

/** Takes what another window made of a draft, unless something was written here that is not kept yet: then theirs goes ahead of it. */
export async function refreshDraft(sessionId: string) {
  if (!opened.has(sessionId) || unkept.has(sessionId)) return;
  await opened.get(sessionId);
  const saved = saving.get(sessionId);
  await saved;
  const raw = await client.request<string | null>("state_get", { key: keyOf(sessionId) }).catch(() => undefined);
  if (raw === undefined || raw === (known.get(sessionId) ?? null) || gone.has(sessionId)) return;
  // This window wrote it meanwhile: the answer may be from before.
  if (saving.get(sessionId) !== saved) return;
  const kept = parseKept(raw);
  const { files } = draftOf(useDrafts.getState(), sessionId);
  // A file on its way is this window's to finish.
  if (files.some((file) => file.path === null && !file.problem)) return;
  known.set(sessionId, raw);
  if (unkept.has(sessionId)) return kept ? putBack(sessionId, writtenOf(kept)) : undefined;
  useDrafts.setState((state) => ({ [sessionId]: { ...draftOf(state, sessionId), ...(kept ? writtenOf(kept) : BLANK) } }));
  dropPreviews(files);
}

/** Whether a chat has something written or on its way, once crewd holds the same. Not known, as with crewd away, is that it has. */
export async function hasDraft(sessionId: string): Promise<boolean> {
  await opened.get(sessionId);
  if (timers.has(sessionId)) {
    clearTimeout(timers.get(sessionId));
    save(sessionId);
  }
  await saving.get(sessionId);
  const { out, ...written } = draftOf(useDrafts.getState(), sessionId);
  return !opened.has(sessionId) || out.length > 0 || !isBlank(written);
}

/** Whether something is on its way to crewd that this window has to see there: a file, or a message. */
export const isBusy = (): boolean =>
  Object.values(useDrafts.getState()).some(({ files, out }) => files.some(({ path, problem }) => path === null && !problem) || out.some(({ taken, problem }) => !taken && !problem));

/** Nothing was ever written to a chat that has just been made: there is nothing to read of it. */
export function startDraft(sessionId: string) {
  opened.set(sessionId, Promise.resolve([]));
  known.set(sessionId, null);
}

/** All that was written to a chat is another's: the one that was made in its place. */
export function moveDraft(from: string, to: string) {
  listen();
  const { [from]: draft, ...rest } = useDrafts.getState();
  startDraft(to);
  forget(from);
  if (draft) {
    useDrafts.setState({ ...rest, [to]: draft }, true);
    if (draft.out.length > 0 || !isBlank(draft)) changeDraft(to, () => ({}));
  }
  // After what was being kept of it.
  void (saving.get(from) ?? Promise.resolve()).then(() => client.request("state_delete", { key: keyOf(from) })).catch(() => {});
}

/** Nothing is kept under it again. */
function forget(id: string) {
  gone.add(id);
  clearTimeout(timers.get(id));
  timers.delete(id);
  unkept.delete(id);
  localStorage.removeItem(hereOf(id));
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  others = new BroadcastChannel("crew-drafts");
  others.addEventListener("message", ({ data }) => void refreshDraft(data as string));
  // The window may go before crewd has answered. A phone ends one that is not in front without another word.
  const keepAll = () => {
    for (const id of unkept) keepHere(id, keptOf(draftOf(useDrafts.getState(), id), Date.now()));
  };
  window.addEventListener("pagehide", keepAll);
  window.addEventListener("visibilitychange", keepAll);
  onSessionsGone((ids) => {
    for (const id of ids) {
      forget(id);
      const { [id]: draft, ...rest } = useDrafts.getState();
      if (!draft) continue;
      useDrafts.setState(rest, true);
      dropPreviews([...draft.files, ...draft.out.flatMap((message) => message.files)]);
      // One on another machine has its draft here, and only this window to drop it.
      void client.request("state_delete", { key: keyOf(id) }).catch(() => {});
    }
  });
}
