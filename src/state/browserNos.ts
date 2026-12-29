import type { LeaveNo } from "../lib/browser/bridge";
import { browserHost } from "../lib/host";
import type { AccessAsk } from "./browserAccess";
import { chatsIn } from "./chatsOf";
import { useSessions } from "./sessions";

/** What the person said no to, as main keeps it, until they write in that chat again. */
let nos: readonly LeaveNo[] = [];
export const hearNos = (said: readonly LeaveNo[]) => void (nos = said);

/** A session and whoever started it, the nearest first, up to the chat it is asked in. */
const kinOf = ({ sessionId, chats }: AccessAsk): string[] => [...new Set([...chatsIn(useSessions.getState().rows, sessionId), ...chats])];

/** Whether the person said no to what a crewd asks: it hears so, and they are not asked. */
export function isRefused(ask: AccessAsk): boolean {
  const chat = kinOf(ask).at(-1);
  return nos.some((no) => no.why === "site" && no.machine === ask.envId && no.chat === chat && no.workspaceId === ask.workspaceId && no.site === ask.site && no.signsIn === ask.signsIn);
}

export const refuse = (ask: AccessAsk) => browserHost()?.refuse?.({ machine: ask.envId, workspaceId: ask.workspaceId, url: ask.url, signsIn: ask.signsIn, kin: kinOf(ask) });

/** The person writes to a session: what they said no to there, or to one it started, may be asked again. */
export function wroteTo(sessionId: string) {
  const { rows } = useSessions.getState();
  browserHost()?.wrote?.([sessionId, ...Object.keys(rows).filter((id) => id !== sessionId && chatsIn(rows, id).includes(sessionId))]);
}
