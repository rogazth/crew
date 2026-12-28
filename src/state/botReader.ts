import { client } from "../lib/client";
import { envOfSession, onConnected } from "../lib/client/registry";
import type { SessionStatusEvent, SessionUpdated } from "../lib/protocol";
import type { Reloader } from "../lib/reloader";

/** How each bot on screen is read, by what of it. */
const reads = new Map<string, Set<() => void>>();
/** Reads again what could not be. */
export const readBotAgain = (sessionId: string) => reads.get(sessionId)?.forEach((load) => load());

/** A turn says several things at once: what it left is read after them. */
const SETTLE_MS = 250;

/**
 * Keeps what is read of a bot current while it is on screen. crewd does not say what changed of it, only that it moved: it learned
 * something, a turn of it ended, or another window wrote. The answer ends it.
 */
export function whileShown(sessionId: string, { load, stop }: Reloader): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(load, SETTLE_MS);
  };
  load();
  const mine = reads.get(sessionId) ?? new Set();
  reads.set(sessionId, mine.add(load));
  const stops = [
    client.on("session-updated", (payload) => (payload as SessionUpdated).session.id === sessionId && soon()),
    client.on("session-status", (payload) => (payload as SessionStatusEvent).sessionId === sessionId && soon()),
    onConnected((envId) => envId === envOfSession(sessionId) && load()),
  ];
  return () => {
    clearTimeout(timer);
    mine.delete(load);
    if (mine.size === 0) reads.delete(sessionId);
    stop();
    for (const end of stops) end();
  };
}

/** An older crewd does not know the call: there is nothing to wait for. */
export const isUnknown = (failure: unknown): boolean => /^Unknown method/.test(String((failure as Error | undefined)?.message));
