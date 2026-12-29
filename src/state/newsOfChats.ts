import { failureText } from "../lib/failure";
import type { Block } from "../lib/blocks";
import { client } from "../lib/client";
import { getLinks, machineOfSession, onConnected } from "../lib/client/registry";
import { answerOf, askOf, failureOf, lineSaid } from "../lib/lastSaid";
import type { SessionStatusEvent, SessionUpdated, TranscriptApply, UserAsked } from "../lib/protocol";
import type { Session, SessionStatus } from "../lib/types";
import { isSubagent } from "./arrange";
import { countWaiting } from "./badge";
import { useAccess } from "./browserAccess";
import { settle, tell, type News } from "./notices";
import { chatWord } from "./onScreen";
import { useSessions } from "./sessions";

const ASKS: readonly News["kind"][] = ["approval", "needs-input"];
const busy = (status: string) => status === "working" || status === "starting" || status === "needs-input";

/** The chats at work, and where: one that ended while its machine could not be heard is asked about when it is back. */
const working = new Map<string, { env: string; status: string }>();
/** The subagents the person wrote to: that turn is theirs to hear of. Any other tells the agent that started it. */
const writtenTo = new Set<string>();
/** The chats that sent the person something in the middle of a turn: its answer takes that notice's place. */
const sent = new Set<string>();

/** One of a workspace that was not looked at yet is asked for. Null for what is no chat, or was deleted. */
async function chatOf(id: string, env: string): Promise<Session | null> {
  const row = useSessions.getState().rows[id] ?? (await client.request<Session | null>("session_get", { id }, env).catch(() => null));
  return row && ["bot", "terminal", "child"].includes(row.kind) ? row : null;
}

const isTheirs = ({ id, kind, launchedBy }: Session) => kind !== "child" || Boolean(launchedBy) || writtenTo.has(id);

/** A turn is read from its end: what it said, or asks. */
const TAIL = 20;
const tailOf = (sessionId: string, env: string) =>
  client.request<{ blocks: Block[] }>("transcript_tail", { sessionId, limit: TAIL, steps: false }, env).then(
    ({ blocks }) => blocks,
    () => [],
  );

function tellOf(chat: Session, news: Pick<News, "kind" | "text"> & Partial<News>) {
  // The switch each chat has. An older crewd may not say.
  if (chat.notifications === false) return;
  const { id, kind, name, provider, workspaceId } = chat;
  void tell({ about: chatWord(id), title: name, lead: kind === "bot" ? { bot: id } : { provider }, target: { workspaceId, sessionId: id }, ...news });
}

async function ended(id: string, env: string, status: "done" | "error") {
  const instead = sent.delete(id);
  const chat = await chatOf(id, env);
  const theirs = chat && isTheirs(chat);
  writtenTo.delete(id);
  if (!theirs) return;
  const blocks = await tailOf(id, env);
  const text = status === "done" ? answerOf(blocks) : failureOf(blocks);
  if (text === null) return;
  countWaiting(chat, true);
  if (status === "done") tellOf(chat, { kind: "done", text: text || "Finished", instead });
  else tellOf(chat, { kind: "error", text: text ? failureText(text) : "Ended with an error" });
}

/** What it asks is written just after it says that it waits. */
const ASKED_MS = 300;

async function asks(id: string, env: string) {
  const chat = await chatOf(id, env);
  // Of a subagent crewd says it itself, and only what is the person's to answer.
  if (!chat || chat.kind === "child") return;
  countWaiting(chat, true);
  let ask = askOf(await tailOf(id, env));
  if (!ask) {
    await new Promise((resolve) => setTimeout(resolve, ASKED_MS));
    ask = askOf(await tailOf(id, env));
  }
  if (working.get(id)?.status === "needs-input") tellOf(chat, ask ?? { kind: "needs-input", text: "Waits for your answer" });
}

function hear(id: string, env: string, status: SessionStatus) {
  if (busy(status)) working.set(id, { env, status });
  else working.delete(id);
  if (status === "needs-input") return void asks(id, env);
  // At work again, that it failed is old. What it said last is not, until it is read.
  settle(chatWord(id), status === "working" ? [...ASKS, "error"] : ASKS);
  if (!forMates.has(id)) settle(mateWord(id), ASKS);
  if (status === "done" || status === "error") return void ended(id, env, status);
  countWaiting({ id }, false);
  if (busy(status)) return;
  // Stopped, or with nothing to say.
  writtenTo.delete(id);
  sent.delete(id);
}

/** What a chat asks for one of its subagents, as one word: the chat may have news of its own meanwhile. */
const mateWord = (subagentId: string) => `asks:${subagentId}`;
/** Chats with a permission of their own to ask for a subagent. It waits though the chat goes on, or ends its turn. */
const forMates = new Set<string>();

/** What a subagent needs of the person is asked by the chat they are in, where it is answered. */
async function subagentAsks({ sessionId, subagentId, kind, text }: UserAsked, env: string) {
  const parent = await chatOf(sessionId, env);
  if (!parent) return;
  if (subagentId === sessionId) forMates.add(sessionId);
  else working.set(subagentId, { env, status: "needs-input" });
  tellOf(parent, { kind: kind === "question" ? "needs-input" : "approval", text: lineSaid(text), about: mateWord(subagentId), alsoOn: [chatWord(sessionId)] });
}

/** The chat the person is in: its own, or for a subagent the one at the head of its line. */
async function headChat(id: string, env: string): Promise<Session | null> {
  const seen = new Set<string>();
  let chat = await chatOf(id, env);
  while (chat && isSubagent(chat) && !seen.has(chat.id)) {
    seen.add(chat.id);
    const parent = await chatOf(chat.parentId!, env);
    if (!parent) break;
    chat = parent;
  }
  return chat;
}

/** An agent that asks to use the person's browser waits for them too, though its machine only knows that it works. */
function followAccess() {
  const since = Date.now();
  const told = new Set<string>();
  useAccess.subscribe(({ asks }, before) => {
    for (const { id, sessionId, sessionName, workspaceId, envId, site, createdAt } of asks) {
      if (told.has(id)) continue;
      told.add(id);
      if (createdAt < since) continue;
      void headChat(sessionId, envId).then((chat) => {
        const head = chat?.id ?? sessionId;
        const own = head === sessionId;
        const text = own ? `Asks to use your browser on ${site}` : `${sessionName} asks to use your browser on ${site}`;
        const lead = chat?.kind === "bot" ? { bot: head } : { provider: chat?.provider ?? "" };
        const about = own ? chatWord(sessionId) : mateWord(sessionId);
        if (chat?.notifications !== false) void tell({ kind: "approval", about, alsoOn: [chatWord(head)], same: id, title: chat?.name ?? sessionName, text, lead, target: { workspaceId, sessionId: head } });
      });
    }
    for (const { id, sessionId } of before.asks) if (!asks.some((ask) => ask.id === id)) for (const about of [chatWord(sessionId), mateWord(sessionId)]) settle(about, ["approval"]);
  });
}

export function followChats() {
  client.on("session-status", (payload, env) => {
    const { sessionId, status } = payload as SessionStatusEvent;
    hear(sessionId, env, status as SessionStatus);
  });
  client.on("user-asked", (payload, env) => void subagentAsks(payload as UserAsked, env));
  client.on("transcript-apply", (payload, env) => {
    const { sessionId, event } = payload as TranscriptApply;
    if (event.type === "user.message" && !event.fromBot && !event.hidden) writtenTo.add(sessionId);
    if (event.type !== "message.sent") return;
    const [file, ...more] = event.files ?? [];
    const text = lineSaid(event.text) || (file ? (more.length > 0 ? `Sent ${more.length + 1} files` : `Sent ${file.name}`) : "Finished");
    sent.add(sessionId);
    void chatOf(sessionId, env).then((chat) => chat && isTheirs(chat) && tellOf(chat, { kind: "done", text }));
  });
  // Read somewhere else, in another window of theirs.
  client.on("session-updated", (payload) => {
    const { id, status, pendingConfirms } = (payload as SessionUpdated).session;
    if (!pendingConfirms && forMates.delete(id)) settle(mateWord(id), ASKS);
    if (status !== "idle" || working.has(id)) return;
    settle(chatWord(id));
    countWaiting({ id }, false);
  });

  // Not those that are being reached for the first time: what was so when the window opened is no news.
  const reached = new Set(getLinks().flatMap(({ id, status }) => (status === "online" ? [id] : [])));
  onConnected((env) => {
    if (!reached.has(env)) return void reached.add(env);
    // The rows are still those from before.
    for (const { id, status } of Object.values(useSessions.getState().rows)) if (busy(status) && !working.has(id) && machineOfSession(id) === env) working.set(id, { env, status });
    for (const [id, was] of working) {
      if (was.env !== env) continue;
      void client.request<Session | null>("session_get", { id }, env).then(
        (row) => row && row.status !== was.status && working.get(id) === was && hear(id, env, row.status),
        () => {},
      );
    }
  });
  followAccess();
}
