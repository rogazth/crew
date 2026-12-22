import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { LOCAL, getLinks, machineOfSession, subscribeLinks, type EnvLink } from "../lib/client/registry";
import { isOff, offText } from "../lib/envText";
import type { Session } from "../lib/types";
import { answers, useEnvStates, useSessionLink, useWorkspaceLink } from "./useEnvLinks";
import { useNow } from "./useNow";

const offKey = () =>
  getLinks()
    .filter((link) => link.id !== LOCAL && isOff(link))
    .map((link) => link.id)
    .join("|");

/** The machines that are off, re-rendering only when one goes off or comes back. */
export function useOffMachines(): ReadonlySet<string> {
  const key = useSyncExternalStore(subscribeLinks, offKey);
  return useMemo(() => new Set(key ? key.split("|") : []), [key]);
}

/**
 * The sessions whose machine is not off. The rest keep the status they had
 * when it went, which says nothing of now: none of them calls for attention.
 */
export function useLiveSessions(sessions: Session[]): Session[] {
  const off = useOffMachines();
  return useMemo(
    () => (off.size === 0 ? sessions : sessions.filter((session) => !off.has(machineOfSession(session.id) ?? LOCAL))),
    [off, sessions],
  );
}

/**
 * A machine while it is off, until it answers again: trying it once more
 * doesn't hand back a composer that can't send. Null when it can be written to.
 */
function useWhileOff(link: EnvLink | null): EnvLink | null {
  const [off, setOff] = useState(false);
  const now = link !== null && (isOff(link) || (off && !answers(link)));
  if (now !== off) setOff(now);
  return now ? link : null;
}

/** A session's machine while it is off. */
export const useOffLink = (sessionId: string) => useWhileOff(useSessionLink(sessionId));

/** The machine a workspace's next session would start on, while it is off. */
export const useOffStart = (workspaceId: string) => useWhileOff(useWorkspaceLink(workspaceId));

/** Where a session runs, as its row says it. */
export type SessionMachine = {
  /** The machine's name; null while saying it adds nothing, as with every session on this Mac. */
  name: string | null;
  remote: boolean;
  /** "Off 2h" while the machine is off; null while the session can be used. */
  off: string | null;
};

const HERE: SessionMachine = { name: null, remote: false, off: null };

function machinesOf(sessions: Session[], links: EnvLink[], now: number): Map<string, SessionMachine> | null {
  const envs = new Set([LOCAL, ...sessions.map((session) => machineOfSession(session.id) ?? LOCAL)]);
  if (envs.size === 1) return null;
  return new Map(
    [...envs].map((env) => {
      const link = links.find((item) => item.id === env) ?? null;
      const name = link?.name ?? (env === LOCAL ? "This Mac" : "Another machine");
      return [env, { name, remote: env !== LOCAL, off: env === LOCAL ? null : offText(link, now) }];
    }),
  );
}

/** Where each of a list's sessions runs. The names show once the list reaches past this Mac. */
export function useSessionMachines(sessions: Session[]): (session: Session) => SessionMachine {
  const links = useEnvStates();
  const off = useOffMachines();
  const now = useNow(60_000, off.size > 0);
  const machines = useMemo(() => machinesOf(sessions, links, now), [links, now, sessions]);
  return useCallback((session) => machines?.get(machineOfSession(session.id) ?? LOCAL) ?? HERE, [machines]);
}
