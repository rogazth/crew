import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession, onConnected } from "../lib/client/registry";
import { askedOf, follow, unlinked, withLinks, type Mention } from "../lib/composing";
import { withExtras } from "../lib/extras";
import { plainMentions } from "../lib/crewRefs";
import { failureText } from "../lib/failure";
import { providerName } from "../lib/models";
import type { AttachedFile } from "../lib/blocks";
import type { MailboxChanged, ThreadLetter, TurnStarted } from "../lib/protocol";
import { commandsOf, folderOf } from "./composerCommands";
import { BLANK, canSend, changeDraft, draftOf, dropPreviews, keptHere, openDraft, putBack, useDrafts, type Draft, type Outgoing } from "./drafts";
import { pathOf, retryFile } from "./draftFiles";
import { useSessions } from "./sessions";
import { showToast } from "./toasts";
import { chatOf, showEnd, type Chat } from "./transcripts";
import { forgetUnsaid, isHidden } from "./unsaid";

type Composing = {
  /** What the person sent while it worked, and the turn has not read: into it (`steering`), or for the next one. By chat. */
  letters: Record<string, ThreadLetter[]>;
  /** What went wrong with the last thing done from the composer, by chat. */
  problems: Record<string, string>;
  /** The chats whose agent was not started again, for that stops what it left running. What that is, their problem says. */
  busy: Record<string, true>;
};

export const useComposing = create<Composing>()(() => ({ letters: {}, problems: {}, busy: {} }));

export function sayProblem(sessionId: string, failure: unknown) {
  useComposing.setState(({ problems: { [sessionId]: _, ...problems }, busy: { [sessionId]: __, ...busy } }) => ({ busy, problems: failure === null ? problems : { ...problems, [sessionId]: failureText(failure) } }));
}

/** Everyone a message to this chat can name. Not a subagent: it is of whoever started it. */
export const namedIn = (sessionId: string): { id: string; name: string }[] => {
  const { rows } = useSessions.getState();
  const { workspaceId } = rows[sessionId] ?? {};
  return Object.values(rows).filter((row) => row.workspaceId === workspaceId && row.id !== sessionId && row.kind !== "child" && !isHidden(row.id));
};

/** The last thing the person said in the chat, among what is held of it. */
const lastSaid = ({ rows, row }: Chat): string | null => rows.findLast((id) => row.get(id)?.by === "me") ?? null;

/** It would be among the last rows: a long chat is not looked through each time something is written in it. */
const LANDS_WITHIN = 30;

/** Whether the chat shows a message already, so that it is not drawn twice while the answer to its call is on its way. */
export function hasLanded({ rows, row, blocks }: Chat, { text, letterId, after }: { text: string | null; letterId?: string | undefined; after: string | null }): boolean {
  for (let at = rows.length - 1; at >= Math.max(0, rows.length - LANDS_WITHIN) && rows[at] !== after; at -= 1) {
    if (row.get(rows[at]!)?.by !== "me") continue;
    const block = blocks.get(rows[at]!);
    if (block && ((letterId !== undefined && block.letterId === letterId) || plainMentions(block.text).trim() === text)) return true;
  }
  return false;
}

const change = (sessionId: string, nonce: string, changes: Partial<Outgoing>) =>
  changeDraft(sessionId, ({ out }) => ({ out: out.map((message) => (message.nonce === nonce ? { ...message, ...changes } : message)) }));

function forget(sessionId: string, nonce: string) {
  const message = draftOf(useDrafts.getState(), sessionId).out.find((one) => one.nonce === nonce);
  changeDraft(sessionId, ({ out }) => ({ out: out.filter((one) => one.nonce !== nonce) }));
  return message;
}

/** The messages of a chat go one after the other, in the order they were written. */
const lines = new Map<string, Promise<void>>();

function deliver(sessionId: string, message: Outgoing) {
  lines.set(sessionId, (lines.get(sessionId) ?? Promise.resolve()).then(() => tryOnce(sessionId, message)));
}

/** By how long the chat is sure to show a message that crewd took. */
const SHOWN_MS = 3000;

async function tryOnce(sessionId: string, { nonce, text, files, named, waits }: Outgoing) {
  try {
    const sent = await Promise.all(files.map(async (file): Promise<AttachedFile> => ({ name: file.name, kind: file.kind, size: file.size, path: await pathOf(file) })));
    const asked = askedOf(text, /(?<!\S)\//.test(text) ? await commandsOf(sessionId) : []);
    // The words after a command are its own.
    const said = asked.command ? text : withLinks(text, namedIn(sessionId), named);
    // crewd finds the folder by itself; one of 0.13 or before works in the one it is told.
    const cwd = folderOf(sessionId)?.cwd ?? "";
    const start = () => client.request<TurnStarted>("turn_start", { sessionId, cwd, text: said, nonce, ...asked, ...(waits && { mode: "queue" }), ...(sent.length > 0 && { files: sent }) });
    // A link that drops says nothing of whether crewd got it. Asking again is safe: it takes a nonce once.
    const { delivery, letterId } = await start().catch((failure: unknown) => {
      if (failure instanceof Error && failure.name === "EnvDown") return start();
      throw failure;
    });
    change(sessionId, nonce, { taken: true, ...(letterId && { letterId }) });
    forgetUnsaid(sessionId);
    const done = () => dropPreviews(forget(sessionId, nonce)?.files ?? []);
    // It waits: from here on it is one of the letters.
    if (delivery === "queued" || delivery === "steered") await readLetters(sessionId);
    if (useComposing.getState().letters[sessionId]?.some(({ id }) => id === letterId)) done();
    // The next one does not wait for this.
    else setTimeout(done, SHOWN_MS);
  } catch (failure) {
    change(sessionId, nonce, { problem: failureText(failure) });
  }
}

/** What starts the agent of a chat again, typed whole. */
const RELOADS = new Set(["/reload", "/restart"]);

/** Lets go of the agent of a chat: with the next message it starts again in the same conversation, and reads its skills, settings and servers. */
export async function reloadAgent(sessionId: string, force = false) {
  sayProblem(sessionId, null);
  try {
    await client.request("session_restart", { sessionId, force });
    const { provider = "" } = useSessions.getState().rows[sessionId] ?? {};
    // OpenCode's chats share one server, which reads it all at once.
    showToast({ title: provider === "opencode" ? `${providerName(provider)} reloaded` : `${providerName(provider)} reloads with your next message`, lead: { provider }, about: `reload ${sessionId}` });
  } catch (failure) {
    sayProblem(sessionId, failure);
    if (/still running in the background/.test(failureText(failure))) useComposing.setState(({ busy }) => ({ busy: { ...busy, [sessionId]: true } }));
  }
}

/** Sends what is written. It shows at once, and the field is empty for the next. `waits`: while the agent answers, it goes once the answer ends. */
export function send(sessionId: string, waits = false) {
  const { text, files, named, extras } = draftOf(useDrafts.getState(), sessionId);
  if (!canSend({ text, files, extras: extras ?? [] })) return;
  const said = text.trim();
  if (RELOADS.has(said) && files.length === 0 && !extras?.length && useSessions.getState().rows[sessionId]?.kind !== "bot") {
    changeDraft(sessionId, () => BLANK);
    return void reloadAgent(sessionId);
  }
  const wrote = { text: said, named: follow(named, text, said) };
  post(sessionId, extras?.length ? { ...withExtras(said, wrote.named, extras), files, wrote: { ...wrote, extras } } : { ...wrote, files }, BLANK, waits);
}

/** Says something that was chosen, not written: what is in the field stays. */
export const say = (sessionId: string, text: string) => post(sessionId, { text: text.trim(), files: [], named: [] }, {});

function post(sessionId: string, said: Pick<Outgoing, "text" | "files" | "named" | "wrote">, left: Partial<Draft>, waits = false) {
  sayProblem(sessionId, null);
  // It goes at the end, wherever the chat was being read.
  showEnd(sessionId);
  // What the chat shows may be a frame late, so whether it waits is for crewd to say.
  const during = chatOf(sessionId).working;
  const message: Outgoing = { ...said, nonce: crypto.randomUUID(), at: Date.now(), problem: null, taken: false, after: lastSaid(chatOf(sessionId)), during, ...(waits && { waits }) };
  changeDraft(sessionId, ({ out }) => ({ ...left, out: [...out, message] }));
  deliver(sessionId, message);
}

/** How long after it was sent a message goes by itself. Later nobody expects it: it is there, not sent, to be sent or written again. */
const EXPECTED_MS = 10 * 60_000;

/** Brings back a chat's draft, and sends what was on its way when the window went. It has the nonce it had: if crewd got it then, it is not said twice. */
export async function openChatDraft(sessionId: string) {
  sendOthers();
  for (const message of await openDraft(sessionId)) {
    if (Date.now() - message.at < EXPECTED_MS) deliver(sessionId, message);
    else change(sessionId, message.nonce, { problem: "The window closed first" });
  }
}

let looked = false;
/** crewd went with messages on their way in more chats than the one on screen: each goes once its chat is known. */
function sendOthers() {
  if (looked) return;
  looked = true;
  const waiting = new Set(keptHere());
  const look = () => {
    for (const id of waiting) {
      if (!useSessions.getState().rows[id]) continue;
      waiting.delete(id);
      void openChatDraft(id);
    }
    if (waiting.size === 0) stop();
  };
  const stop = useSessions.subscribe(look);
  look();
}

/** Sends what was on its way to a chat that this one was made in the place of. */
export function sendWaiting(sessionId: string) {
  for (const message of draftOf(useDrafts.getState(), sessionId).out) if (!message.taken && !message.problem) deliver(sessionId, message);
}

/** Tries again to send one that did not go. */
export function sendAgain(sessionId: string, message: Outgoing) {
  for (const file of message.files) if (file.problem) retryFile(sessionId, file.id);
  change(sessionId, message.nonce, { problem: null });
  deliver(sessionId, message);
}

/** Puts one that did not go back in the field. */
export function writeAgain(sessionId: string, nonce: string) {
  const message = forget(sessionId, nonce);
  if (message) putBack(sessionId, { files: message.files, ...(message.wrote ?? { text: message.text, named: message.named }) });
}

/** The last message sent, to write it again: one on its way, or what the chat holds. */
export function lastSent(sessionId: string): { text: string; named: readonly Mention[] } | null {
  const waiting = draftOf(useDrafts.getState(), sessionId).out.at(-1);
  if (waiting?.text) return { text: waiting.text, named: waiting.named };
  const chat = chatOf(sessionId);
  const said = useComposing.getState().letters[sessionId]?.at(-1)?.text ?? chat.blocks.get(lastSaid(chat) ?? "")?.text;
  return said ? unlinked(said) : null;
}

/** Letters wake it again. */
export const resumeChat = (sessionId: string) => attempt(sessionId, () => client.request("session_resume", { sessionId }));

export const stopTurn = (sessionId: string) => attempt(sessionId, () => client.request("turn_stop", { sessionId }));

async function attempt(sessionId: string, act: () => Promise<unknown>): Promise<boolean> {
  sayProblem(sessionId, null);
  try {
    await act();
    return true;
  } catch (failure) {
    sayProblem(sessionId, failure);
    return false;
  }
}

const asks = new Map<string, number>();
/** The chats whose letters are here as crewd has them: it says each change. */
const current = new Set<string>();

async function readLetters(sessionId: string) {
  const ask = (asks.get(sessionId) ?? 0) + 1;
  asks.set(sessionId, ask);
  const all = await client.request<ThreadLetter[]>("mailbox_pending", { sessionId }).catch(() => null);
  // One asked for later is newer, whichever comes first.
  if (!all || asks.get(sessionId) !== ask) return;
  current.add(sessionId);
  const mine = all.filter((letter) => letter.from.kind === "user");
  // One that was read leaves the queue a moment before the chat has it: until then it stays where it is.
  const read = (useComposing.getState().letters[sessionId] ?? []).filter(({ id }) => !mine.some((letter) => letter.id === id) && !hasLanded(chatOf(sessionId), { text: null, letterId: id, after: null }));
  setLetters(sessionId, () => [...read, ...mine]);
  if (read.length > 0) setTimeout(() => setLetters(sessionId, (held) => held.filter((letter) => !read.includes(letter))), SHOWN_MS);
}

function setLetters(sessionId: string, to: (held: ThreadLetter[]) => ThreadLetter[]) {
  const held = useComposing.getState().letters[sessionId] ?? [];
  const next = to(held);
  if (JSON.stringify(held) !== JSON.stringify(next)) useComposing.setState(({ letters }) => ({ letters: { ...letters, [sessionId]: next } }));
}

/** Takes back a message that waits for the answer to end. */
export async function takeBack(sessionId: string, letterId: string) {
  // First, for it not to be taken for one that was read.
  setLetters(sessionId, (held) => held.filter(({ id }) => id !== letterId));
  if (!(await attempt(sessionId, () => client.request("mailbox_dispose", { sessionId, letterId })))) await readLetters(sessionId);
}

/** How many composers show each chat. */
const watched = new Map<string, number>();
/** Its letters are others now: read at once where they show, and elsewhere when they do. */
function old(sessionId: string) {
  current.delete(sessionId);
  if (watched.has(sessionId)) void readLetters(sessionId);
}
let listening = false;

/** Keeps what waits to be read in a chat current while its composer shows. Answers what stops it. */
export function watchLetters(sessionId: string): () => void {
  if (!listening) {
    listening = true;
    client.on("mailbox-changed", (payload) => {
      old((payload as MailboxChanged).sessionId);
    });
    // What it said while it was away was missed.
    onConnected((env) => {
      for (const id of new Set([...watched.keys(), ...current])) if (envOfSession(id) === env) old(id);
    });
  }
  watched.set(sessionId, (watched.get(sessionId) ?? 0) + 1);
  if (!current.has(sessionId)) void readLetters(sessionId);
  return () => {
    const left = watched.get(sessionId)! - 1;
    if (left > 0) watched.set(sessionId, left);
    else watched.delete(sessionId);
  };
}
