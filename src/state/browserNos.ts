import { answersToo, type LeaveNo } from "../lib/browser/bridge";
import { envOfSession } from "../lib/client/registry";
import { browserHost } from "../lib/host";
import type { UserWrote } from "../lib/protocol";
import type { AccessAsk } from "./browserAccess";
import { chatsIn } from "./chatsOf";
import { draftOf, useDrafts } from "./drafts";
import { useSessions } from "./sessions";

/** What the person said no to, as main keeps it, until they write in that chat again. */
let nos: readonly LeaveNo[] = [];
export const hearNos = (said: readonly LeaveNo[]) => void (nos = said);

/** A session and whoever started it, the nearest first, up to the chat it is asked in. */
const kinOf = ({ sessionId, chats }: AccessAsk): string[] => [...new Set([...chatsIn(useSessions.getState().rows, sessionId), ...chats])];

/** Whether the person said no to what a crewd asks: it hears so, and they are not asked. */
export function isRefused(ask: AccessAsk): boolean {
  const asked: LeaveNo = { machine: ask.envId, chat: kinOf(ask).at(-1)!, workspaceId: ask.workspaceId, site: ask.site, tab: null, why: "site", signsIn: ask.signsIn };
  return nos.some((no) => answersToo(no, asked));
}

export const refuse = (ask: AccessAsk) => browserHost()?.refuse?.({ machine: ask.envId, workspaceId: ask.workspaceId, url: ask.url, signsIn: ask.signsIn, kin: kinOf(ask) });

/** The person writes to a session: what they said no to there, or to one it started, may be asked again. */
export function wroteTo(sessionId: string, machines?: readonly string[]) {
  const { rows } = useSessions.getState();
  const theirs = [sessionId, ...Object.keys(rows).filter((id) => id !== sessionId && chatsIn(rows, id).includes(sessionId))];
  for (const machine of machines ?? new Set(theirs.map(envOfSession))) {
    const there = theirs.filter((id) => envOfSession(id) === machine);
    if (there.length > 0) browserHost()?.wrote?.(machine, there);
  }
}

/** They wrote from somewhere else: a phone, or another window. What this one sends it has told already, as it was written, and one that it sends again by itself lifts no no. A machine speaks for its own sessions only. */
export const hearWrote = ({ sessionId, nonce }: UserWrote, machine: string) => {
  if (!draftOf(useDrafts.getState(), sessionId).out.some((message) => message.nonce === nonce)) wroteTo(sessionId, [machine]);
};
