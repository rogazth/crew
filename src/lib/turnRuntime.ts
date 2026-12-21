import { isNoReply } from "./noReply";
import * as api from "./api";
import { access } from "./browser/access";
import { client } from "./client";
import { type Answers, type ApprovalDecision, type AttachedFile, type HarnessEvent } from "./blocks";
import { reloadPrompt, type Prompt } from "./confirm";
import { joinBubbles } from "./markdownRuns";
import { announceSession, type NotificationSource } from "./notifications";
import { showToast } from "./toasts";
import * as transcript from "./transcript";
import { providerName } from "./usageData";
import type { Session, SessionStatus } from "./types";
import type { SessionStatusEvent, TranscriptApply, TurnStart, UserAsked } from "./protocol";

/** Runtime-owned columns. The sidebar renders them; only this module writes them. */
export type SessionPatch = Partial<Pick<Session, "status" | "providerSessionId" | "updatedAt">>;

type PatchListener = (id: string, patch: SessionPatch) => void;

type KnownSession = { name: string; workspaceId: string; notifications: boolean; kind: Session["kind"] };

const patchListeners = new Set<PatchListener>();
const statuses = new Map<string, SessionStatus>();
const seenDone = new Set<string>();
/** Bots that told the user something mid-turn, and whose turn has not ended: their answer replaces that banner. */
const sentOnTheWay = new Set<string>();
const known = new Map<string, KnownSession>();
/** Subagents the user wrote to in this window, until that turn ends. */
const userTurns = new Set<string>();
const waiters = new Map<string, Array<(ok: boolean) => void>>();
let foreground: string | null = null;
let booted = false;
/**
 * Sessions whose call waits on the person's leave to use their browser: still
 * working to the daemon, which only knows the call runs, but waiting on the
 * person, so they read as needing input.
 */
let askingBrowser: ReadonlySet<string> = new Set();

/**
 * Sessions with a change they asked for waiting on the user's confirmation in
 * their chat. A routine's card may sit there for days: the sidebar keeps
 * saying so until it is answered.
 */
const confirming = new Set<string>();

function shownStatus(id: string, status: SessionStatus): SessionStatus {
  if (askingBrowser.has(id) && (status === "working" || status === "starting")) return "needs-input";
  if (confirming.has(id) && (status === "working" || status === "starting" || status === "idle" || status === "done")) return "needs-input";
  return status;
}

/** Notes how many cards wait in `session`; true when that changed what its row shows. */
function noteConfirms(session: Pick<Session, "id" | "pendingConfirms">): boolean {
  const had = confirming.has(session.id);
  const has = (session.pendingConfirms ?? 0) > 0;
  if (has) confirming.add(session.id);
  else confirming.delete(session.id);
  return has !== had;
}

function onAccess() {
  const next = new Set(access.requests().map((request) => request.sessionId));
  const changed = [...next].filter((id) => !askingBrowser.has(id)).concat([...askingBrowser].filter((id) => !next.has(id)));
  askingBrowser = next;
  for (const id of changed) {
    const status = statuses.get(id);
    if (status) patch(id, { status: shownStatus(id, status) });
  }
}

export function onSessionPatch(listener: PatchListener): () => void {
  patchListeners.add(listener);
  return () => {
    patchListeners.delete(listener);
  };
}

export function boot(): Promise<void> {
  if (!booted) {
    booted = true;
    client.on("transcript-apply", (payload) => {
      const apply = payload as TranscriptApply;
      onHarness(apply.sessionId, apply.event);
    });
    // The one way a subagent reaches the user: under its parent's name, opening its own card.
    client.on("user-asked", (payload) => {
      const asked = payload as UserAsked;
      const parent = known.get(asked.sessionId);
      if (!parent) return;
      // A card the agent's own change waits on (`confirm`) reads as an approval, as a tool's does.
      const source = asked.kind === "question" ? "needs-input" : "approval";
      announceSession({ ...parent, id: asked.subagentId }, source, asked.text, `asked:${asked.subagentId}`);
    });
    client.on("session-updated", (payload) => {
      const row = (payload as { session: Session }).session;
      if (!noteConfirms(row)) return;
      const status = statuses.get(row.id);
      if (status) patch(row.id, { status: shownStatus(row.id, status) });
    });
    client.on("session-status", (payload) => {
      onStatus(payload as SessionStatusEvent);
    });
    access.subscribe(onAccess);
    client.onReconnect((here = () => true) => {
      for (const id of statuses.keys()) {
        if (!here(id)) continue;
        void transcript.reload(id);
        void resync(id);
      }
    });
  }
  return Promise.resolve();
}

/** Sessions the store says are busy stay busy: the daemon still owns the turn. */
export async function reconcile(sessions: Session[]): Promise<Session[]> {
  await boot();
  return sessions.map((session) => {
    remember(session);
    noteConfirms(session);
    statuses.set(session.id, session.status);
    const shown = shownStatus(session.id, session.status);
    return shown === session.status ? session : { ...session, status: shown };
  });
}

/** The chat the user is looking at; its turns end quiet instead of flagged. */
export function setForeground(id: string | null): void {
  foreground = id;
  if (id && (unread(statuses.get(id)) || seenDone.has(id))) markIdle(id);
}

/** A finished turn, or a failed one, is news until the chat is looked at. */
const unread = (status: SessionStatus | undefined) => status === "done" || status === "error";

export function isWorking(id: string): boolean {
  return transcript.read(id).working;
}

/**
 * Starts a turn with `text`, and resolves when that turn ends: false when it
 * never started or ended in an error. `taken` hears much sooner, once: true
 * when the daemon has accepted the turn, false when it has not and the
 * message is still the sender's to keep.
 */
export async function send(
  session: Session,
  cwd: string,
  text: string,
  files: AttachedFile[] = [],
  options: {
    fresh?: boolean;
    hidden?: boolean;
    mentions?: string[];
    command?: string;
    skills?: string[];
    taken?: (ok: boolean) => void;
  } = {},
): Promise<boolean> {
  const id = session.id;
  remember(session);
  if (transcript.read(id).working) {
    options.taken?.(false);
    return false;
  }
  userTurns.add(id);
  await boot();
  await transcript.load(id);
  const finished = whenSettled(id);
  const params: TurnStart = {
    sessionId: id,
    cwd,
    text,
    ...(files.length > 0 ? { files } : {}),
    ...(options.mentions && options.mentions.length > 0 ? { mentions: options.mentions } : {}),
    ...(options.command ? { command: options.command } : {}),
    ...(options.skills && options.skills.length > 0 ? { skills: options.skills } : {}),
    ...(options.hidden ? { hidden: true } : {}),
    ...(options.fresh ? { fresh: true } : {}),
    // Survives a reconnect mid-send: the daemon accepts this id once, so a
    // retry answers with the turn that already started instead of a second one.
    nonce: crypto.randomUUID(),
  };
  try {
    await startOnce(params);
  } catch (error) {
    options.taken?.(false);
    return failed(id, error);
  }
  options.taken?.(true);
  await transcript.reload(id);
  return finished;
}

/**
 * A message written while the session's turn runs: into that turn (`steer`)
 * or after it (`queue`). The daemon decides what it can do: a CLI that takes
 * no steer queues it. Its letter shows in the queue, then in the transcript
 * when the turn reads it.
 */
export async function pass(
  session: Session,
  cwd: string,
  text: string,
  files: AttachedFile[],
  mode: "steer" | "queue",
  options: { mentions?: string[]; command?: string; skills?: string[] } = {},
): Promise<boolean> {
  const id = session.id;
  remember(session);
  await boot();
  try {
    await startOnce({
      sessionId: id,
      cwd,
      text,
      mode,
      ...(files.length > 0 ? { files } : {}),
      ...(options.mentions && options.mentions.length > 0 ? { mentions: options.mentions } : {}),
      ...(options.command ? { command: options.command } : {}),
      ...(options.skills && options.skills.length > 0 ? { skills: options.skills } : {}),
      nonce: crypto.randomUUID(),
    });
    return true;
  } catch (error) {
    transcript.apply(id, { type: "session.error", message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** A prompt the shell shows, and what confirming it does. */
export type Ask = (confirm: Prompt & { onConfirm: () => Promise<void> }) => void;

/**
 * `/reload` (which `/restart` names too): the session's CLI is let go, and the
 * next message starts it again on the same conversation, reading its skills,
 * settings and servers afresh. It leaves nothing in the transcript, since the
 * conversation goes on as it was: a toast says it was done, and what the
 * daemon refuses (a turn still running) is a note in the chat. While the
 * session's background work runs it asks first, naming it, since that stops
 * with the CLI; without `ask` the daemon's refusal says so instead.
 */
export async function reloadSession(session: Pick<Session, "id" | "provider" | "workspaceId">, ask?: Ask): Promise<void> {
  const { id } = session;
  const reload = async (force: boolean) => {
    await api.sessionRestart(id, force);
    // opencode's sessions share one server, which reads everything again at once; another CLI waits for the next message.
    const now = session.provider === "opencode";
    showToast({
      title: now ? `${providerName(session.provider)} reloaded` : `${providerName(session.provider)} reloads with your next message`,
      body: now ? "It read its skills and settings again." : "It reads its skills and settings again.",
      source: "done",
      target: { workspaceId: session.workspaceId, sessionId: id },
      key: `reload:${id}`,
    });
  };
  try {
    const running = ask ? (await api.backgroundList(id)).commands.filter((command) => command.state === "running") : [];
    if (ask && running.length > 0) {
      const names = running.map((command) => command.description?.trim() || command.command);
      ask({ ...reloadPrompt(names), onConfirm: () => reload(true) });
      return;
    }
    await reload(false);
  } catch (error) {
    transcript.apply(id, { type: "session.error", message: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * A socket that dropped mid-send says nothing about whether the daemon got
 * it. Asking again with the same nonce is safe: it accepts the id once, so
 * either the first one landed and this is answered with it, or it did not
 * and this one runs. Any other error is the daemon's answer, not a gap.
 */
async function startOnce(params: TurnStart): Promise<void> {
  try {
    await api.turnStart(params);
  } catch (error) {
    if (!dropped(error)) throw error;
    await api.turnStart(params);
  }
}

/**
 * The transport's own words for "I never found out": the socket closed under
 * the call (`EnvDown`, "That machine is offline"), or there was no daemon yet.
 */
function dropped(error: unknown): boolean {
  if (error instanceof Error && error.name === "EnvDown") return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith("Crew daemon");
}

function failed(id: string, error: unknown): false {
  finishWaiters(id, false);
  transcript.apply(id, {
    type: "session.error",
    message: error instanceof Error ? error.message : String(error),
  });
  return false;
}

/** The turn that just ended was a quiet one: its last reply is the marker, hidden or not yet marked. */
function endedQuiet(id: string): boolean {
  const blocks = transcript.latestBlocks(id);
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block?.role === "user") return false;
    // Nothing after what the bot sent on the way: that message was the news, and it was announced when it came.
    if (block?.role === "assistant" && block.sent) return true;
    if (block?.role === "assistant") return block.hidden === true || isNoReply(block.text);
  }
  return false;
}

/** Whose `NO_REPLY` is no reply: a bot's and a session of the user's. A subagent's is its result. */
const hasMarker = (kind: Session["kind"] | undefined) => kind === "bot" || kind === "terminal";

function lastReply(id: string, kind: Session["kind"] | undefined): string {
  const bot = kind === "bot";
  // Not the painted snapshot: with the window behind, it still holds the turn before.
  const blocks = transcript.latestBlocks(id);
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    // A quiet reply (`NO_REPLY`) is hidden: it is no reply, and a banner never reads it.
    if (block?.hidden) continue;
    // A `NO_REPLY` that was never marked hidden (the turn failed or was stopped) is no reply either.
    if (hasMarker(kind) && block?.role === "assistant" && isNoReply(block.text)) continue;
    // A bot's reply may open with a separator or hold several bubbles: the banner reads the text, not the `---`.
    if (block?.role === "assistant" && block.text.trim()) return (bot ? joinBubbles(block.text) : block.text).trim().split("\n")[0] ?? "Done";
  }
  return "Done";
}

export async function stop(session: Session): Promise<void> {
  remember(session);
  await boot();
  await api.turnStop(session.id).catch(() => undefined);
}

export function respond(session: Session, requestId: number, decision: ApprovalDecision): void {
  api.turnRespond(session.id, requestId, decision).catch(() => catchUpOnCard(session.id));
}

export function answer(session: Session, requestId: number, answers: Answers | null): void {
  api.turnAnswer(session.id, requestId, answers).catch(() => catchUpOnCard(session.id));
}

/**
 * The daemon would not take the answer: the card was settled while an event that said so was lost
 * (a reconnect), or never reached. The chat and its status are read again, so the card shows how it
 * stands instead of keeping buttons that do nothing.
 */
function catchUpOnCard(id: string) {
  void transcript.reload(id);
  void resync(id);
}

/** Session deleted: kill whatever it was running and drop its transcript cache. */
export async function dispose(id: string): Promise<void> {
  const busy = transcript.read(id).working || statuses.get(id) === "working" || statuses.get(id) === "needs-input";
  if (busy) await api.turnStop(id).catch(() => undefined);
  transcript.forget(id);
  statuses.delete(id);
  seenDone.delete(id);
  finishWaiters(id, false);
}

/**
 * A session reads needs-input just before the question or approval that says
 * what for arrives. News of it waits this long for that, or the cooldown would
 * keep the vague line and shut out the one worth reading.
 */
const ASK_DETAIL_MS = 300;
const vagueAsks = new Map<string, ReturnType<typeof setTimeout>>();

function cancelVagueAsk(id: string) {
  const timer = vagueAsks.get(id);
  if (timer) clearTimeout(timer);
  vagueAsks.delete(id);
}

function announceVagueAsk(id: string) {
  cancelVagueAsk(id);
  vagueAsks.set(
    id,
    setTimeout(() => {
      vagueAsks.delete(id);
      announce(id, "needs-input", "Needs your input");
    }, ASK_DETAIL_MS),
  );
}

/** What a notification says of files sent without a word: the one's name, or how many. */
function sentFilesLine(files: readonly { name: string }[] | undefined): string {
  if (!files?.length) return "";
  return files.length === 1 ? `Sent ${files[0]!.name}` : `Sent ${files.length} files`;
}

function onHarness(id: string, event: HarnessEvent) {
  // A bot wrote to the user in the middle of its turn: it is news now, as its answer will be at the end.
  if (event.type === "message.sent") {
    sentOnTheWay.add(id);
    announce(id, "done", joinBubbles(event.text).trim().split("\n")[0] || sentFilesLine(event.files) || "Done");
  }
  if (event.type === "approval.requested") {
    cancelVagueAsk(id);
    announce(id, "approval", `Wants to run: ${event.title}`);
  }
  if (event.type === "question.requested") {
    const first = event.questions[0];
    if (first) {
      cancelVagueAsk(id);
      announce(id, "needs-input", `Asks: ${first.question}`);
    }
  }
}

function onStatus(event: SessionStatusEvent) {
  const id = event.sessionId;
  const status = event.status as SessionStatus;
  statuses.set(id, status);
  if (status === "done") seenDone.add(id);
  if (status === "idle" || status === "working" || status === "error") seenDone.delete(id);
  transcript.setWorking(id, status === "working" || status === "needs-input" || status === "starting");
  const quiet = unread(status) && foreground === id;
  const display = shownStatus(id, quiet ? "idle" : status);
  if (display !== status && (quiet || !confirming.has(id))) void api.markSessionRead(id).catch(() => {});
  patch(id, {
    status: display,
    updatedAt: event.updatedAt,
    ...(event.providerSessionId ? { providerSessionId: event.providerSessionId } : {}),
  });
  if (status === "needs-input") announceVagueAsk(id);
  else cancelVagueAsk(id);
  if (status === "done" || status === "idle" || status === "error" || status === "exited") {
    finishWaiters(id, status !== "error");
    if (status === "error") announce(id, "error", "Ran into an error");
    // A quiet turn (`NO_REPLY`, a bot's or a session of the user's) leaves a `done` of an earlier reply as it was, and says
    // nothing of its own: a letter between agents that ends in silence is no news. An answer that follows the bot's opening
    // line closely takes that banner's place instead of being dropped by the cooldown.
    const kind = known.get(id)?.kind;
    if (status === "done" && !(hasMarker(kind) && endedQuiet(id))) announce(id, "done", lastReply(id, kind), sentOnTheWay.has(id));
    sentOnTheWay.delete(id);
    userTurns.delete(id);
  }
}

/**
 * A turn may have started or ended while the socket was down, and the event
 * that said so went with it: without this the row spins on after the turn
 * ended, or sits idle through one that began.
 */
async function resync(id: string) {
  const row = await api.getSession(id).catch(() => null);
  if (!row || row.status === statuses.get(id)) return;
  onStatus({ sessionId: id, status: row.status, updatedAt: row.updatedAt });
}

function markIdle(id: string) {
  transcript.setWorking(id, false);
  patch(id, { status: "idle" });
  void api.markSessionRead(id).catch(() => {});
}

/** The list as it stands: a title written after the first send, or a switch flipped, reaches the next banner. */
export function rememberSessions(sessions: Session[]): void {
  for (const session of sessions) remember(session);
}

function remember(session: Session) {
  known.set(session.id, { name: session.name, workspaceId: session.workspaceId, notifications: session.notifications, kind: session.kind });
}

/** News of a session this window knows; one it never listed has no name to put on it. */
function announce(id: string, source: NotificationSource, body: string, replaces = false) {
  const row = known.get(id);
  // A subagent answers to the session that started it, which asks the user if
  // it has to. A turn the user started in its tab is theirs to hear of.
  if (row && (row.kind !== "child" || userTurns.has(id))) announceSession({ id, ...row }, source, body, undefined, replaces);
}

function whenSettled(id: string): Promise<boolean> {
  return new Promise((resolve) => {
    const list = waiters.get(id) ?? [];
    list.push(resolve);
    waiters.set(id, list);
  });
}

function finishWaiters(id: string, ok: boolean) {
  const list = waiters.get(id);
  if (!list) return;
  waiters.delete(id);
  for (const resolve of list) resolve(ok);
}

/** A terminal learned which provider session it is running. */
export function bindProviderSession(id: string, providerSessionId: string): void {
  patch(id, { providerSessionId });
}

function patch(id: string, change: SessionPatch): void {
  for (const listener of patchListeners) listener(id, change);
}
