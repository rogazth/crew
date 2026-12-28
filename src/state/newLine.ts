import { create } from "zustand";
import { isInFront, onFront } from "./front";
import { persist } from "./persist";
import { onSessionsGone } from "./sessions";
import { agentRowIn, lastPosOf, onChat } from "./transcripts";

/** Until where each chat was read in this window, by position. A chat with nothing here was never seen in it. */
const useRead = create<Record<string, number>>()(persist(() => ({}), { name: "crew:read", version: 1 }));

/** The row each open chat says "New" over: the first of what came while nobody looked. */
const useNew = create<Record<string, string>>()(() => ({}));
export const useIsNew = (sessionId: string, row: string): boolean => useNew((state) => state[sessionId] === row);
export const newRowOf = (sessionId: string): string | undefined => useNew.getState()[sessionId];

/** A chat that is drawn. `shown`: in how many places it is on screen. `caughtUp`: the person has seen all there was since they last came. */
type Followed = { drawn: number; shown: number; caughtUp: boolean; from: number; to: number; stop: () => void };
const followed = new Map<string, Followed>();

function drop<T>(all: Record<string, T>, ids: Iterable<string>): Record<string, T> {
  const next = { ...all };
  for (const id of ids) delete next[id];
  return next;
}

function say(sessionId: string, row: string | null) {
  if ((newRowOf(sessionId) ?? null) === row) return;
  if (row === null) useNew.setState(drop(useNew.getState(), [sessionId]), true);
  else useNew.setState({ [sessionId]: row });
}

function look(sessionId: string, chat: Followed) {
  const last = lastPosOf(sessionId);
  if (last === null) return;
  const read = useRead.getState()[sessionId];
  if (!chat.caughtUp && read !== undefined && last > read && (chat.to === 0 || agentRowIn(sessionId, read + 1, last))) Object.assign(chat, { from: read + 1, to: last });
  // It may be further back than what is here, and come as the reader goes up.
  say(sessionId, chat.to === 0 ? null : agentRowIn(sessionId, chat.from, chat.to));
  if (chat.shown === 0 || !isInFront()) return;
  chat.caughtUp = true;
  if (read !== last) useRead.setState({ [sessionId]: last });
}

function start(sessionId: string): Followed {
  const chat: Followed = { drawn: 0, shown: 0, caughtUp: false, from: 0, to: 0, stop: () => {} };
  const stops = [
    onChat(sessionId, () => look(sessionId, chat)),
    onFront(() => {
      if (!isInFront()) chat.caughtUp = false;
      look(sessionId, chat);
    }),
  ];
  chat.stop = () => stops.forEach((stop) => stop());
  followed.set(sessionId, chat);
  return chat;
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onSessionsGone((ids) => useRead.setState(drop(useRead.getState(), ids), true));
}

/** Follows until where a chat is read while it is drawn. `show` says that it is on screen, and answers what says that it no longer is. */
export function followRead(sessionId: string): { show: () => () => void; stop: () => void } {
  listen();
  const chat = followed.get(sessionId) ?? start(sessionId);
  chat.drawn += 1;
  look(sessionId, chat);
  return {
    show: () => {
      chat.shown += 1;
      look(sessionId, chat);
      return () => {
        chat.shown -= 1;
        // Left, it was read: the next time it says what is new since now.
        if (chat.shown === 0) Object.assign(chat, { caughtUp: false, from: 0, to: 0 });
        look(sessionId, chat);
      };
    },
    stop: () => {
      chat.drawn -= 1;
      if (chat.drawn > 0) return;
      chat.stop();
      followed.delete(sessionId);
      say(sessionId, null);
    },
  };
}

/** Marked as read without being opened: nothing says until where, so it starts to count again when it is next seen. */
export function forgetRead(sessionIds: readonly string[]) {
  useRead.setState(drop(useRead.getState(), sessionIds), true);
}
