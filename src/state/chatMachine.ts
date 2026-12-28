import { useSyncExternalStore } from "react";
import { envOfSession, envsOf, everyoneListed, getLinks, linkOf, LOCAL, reconnect, subscribeLinks } from "../lib/client/registry";
import { isOff } from "../lib/envText";
import { awayText, hearAway } from "./away";
import { useSessions } from "./sessions";

/** Why a chat's machine can't be reached, in a line; null while it can. */
export const useChatMachine = (sessionId: string): string | null =>
  useSyncExternalStore(hearAway, () => {
    const env = envOfSession(sessionId);
    const link = linkOf(env);
    if (!link || !isOff(link)) return null;
    return awayText(env);
  });

/** Tries it again, and does not wait for its next turn. */
export const wakeChatMachine = (sessionId: string) => reconnect(envOfSession(sessionId));

/** Whether some machine has yet to say which workspaces it has. One that is off is not waited for. */
function stillReaching(): boolean {
  const others = getLinks().filter((link) => link.id !== LOCAL);
  return !everyoneListed() && (others.some((link) => link.status === "connecting") || !others.some(isOff));
}

/**
 * What is known of a chat that is on no list yet: that it may still come, that a machine of its workspace does not answer and may have it,
 * in a line, or that it is on none of them.
 */
export function useUnlistedChat(workspaceId: string): "soon" | "gone" | { off: string } {
  const whole = useSessions((state) => state.whole[workspaceId] ?? false);
  const reaching = useSyncExternalStore(subscribeLinks, stillReaching);
  const off = useSyncExternalStore(hearAway, () => {
    const env = envsOf(workspaceId).find((id) => {
      const link = id === LOCAL ? null : linkOf(id);
      return link !== null && isOff(link);
    });
    return env ? awayText(env) : null;
  });
  return off !== null ? { off } : whole && !reaching ? "gone" : "soon";
}
