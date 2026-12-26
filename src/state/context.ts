import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession, onConnected } from "../lib/client/registry";
import { nextReading } from "../lib/context";
import type { ContextReading, TranscriptApply } from "../lib/protocol";
import { onSessionsGone } from "./sessions";

/** How full each chat's context is, as its provider last said it. One whose provider does not say has none. */
export const useContexts = create<Record<string, ContextReading>>()(() => ({}));

/** The chats whose reading is here as crewd has it: it says each change. */
const current = new Set<string>();
/** How many times each chat was asked for or heard of: an answer that is not to the last of them is old. */
const news = new Map<string, number>();
const watched = new Map<string, number>();

const next = (sessionId: string): number => {
  const turn = (news.get(sessionId) ?? 0) + 1;
  news.set(sessionId, turn);
  return turn;
};

function forget(sessionId: string) {
  if (sessionId in useContexts.getState()) useContexts.setState(({ [sessionId]: _, ...held }) => held, true);
}

async function read(sessionId: string) {
  const mine = next(sessionId);
  current.add(sessionId);
  try {
    const reading = await client.request<ContextReading | null>("session_context", { sessionId });
    if (news.get(sessionId) !== mine) return;
    if (reading) useContexts.setState({ [sessionId]: reading });
    else forget(sessionId);
  } catch {
    // An older crewd has none to give, and a machine that went is asked again when it is back.
  }
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  client.on("transcript-apply", (payload) => {
    const { sessionId, event } = payload as TranscriptApply;
    if (event.type !== "context.updated") return;
    next(sessionId);
    const reading = nextReading(useContexts.getState()[sessionId], event);
    if (reading) useContexts.setState({ [sessionId]: reading });
    else forget(sessionId);
  });
  // What it said while it was away was missed.
  onConnected((env) => {
    for (const id of new Set([...watched.keys(), ...current])) {
      if (envOfSession(id) !== env) continue;
      current.delete(id);
      if (watched.has(id)) void read(id);
    }
  });
  onSessionsGone((ids) => {
    for (const id of ids) {
      current.delete(id);
      news.delete(id);
      forget(id);
    }
  });
}

/** Keeps a chat's reading current while it shows. It is asked for once: from then on crewd says it. Answers what stops it. */
export function watchContext(sessionId: string): () => void {
  listen();
  watched.set(sessionId, (watched.get(sessionId) ?? 0) + 1);
  if (!current.has(sessionId)) void read(sessionId);
  return () => {
    const left = watched.get(sessionId)! - 1;
    if (left > 0) watched.set(sessionId, left);
    else watched.delete(sessionId);
  };
}
