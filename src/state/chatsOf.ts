import { sameList } from "./arrange";
import { useSessions } from "./sessions";

type Kin = Record<string, { parentId?: string } | undefined>;

/** The chats something of a session is shown in: its own, and those of whoever started it, up to the first. */
export function chatsIn(rows: Kin, sessionId: string): string[] {
  const chats: string[] = [];
  for (let id: string | undefined = sessionId; id && !chats.includes(id); id = rows[id]?.parentId) chats.push(id);
  return chats;
}

/** Whatever was found of a session, with the chats it is shown in. The same one while they are the same. */
export function withChats<T extends { sessionId?: string; chats: readonly string[] }>(held: T): T {
  const chats = sameList(held.chats as string[], held.sessionId ? chatsIn(useSessions.getState().rows, held.sessionId) : []);
  return chats === held.chats ? held : { ...held, chats };
}

/** Says when who started whom may be another. A machine says what waits before it says its sessions. */
export const onKin = (hear: () => void) => useSessions.subscribe((now, before) => now.lists !== before.lists && hear());
