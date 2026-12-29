/**
 * What the person let agents do in this window's browser: which session, on which machine, on which sites of which workspace, and until
 * when. It is the list every call is held to, whatever the crewd that sends it says: only a yes given in this window writes in it (leave
 * that a crewd gives is that crewd's own affair).
 */

import { LEAVE_MOST_MS, LEAVE_MS, type AgentLeave } from "../../src/lib/browser/bridge";
import { siteOf } from "../../src/lib/browser/site";

/** Until when a yes counts, and until when at most, whatever it is used. */
type Until = { at: number; most: number };

/** A session as its machine names it. `parents`: whoever started it, the nearest first: what one of them may, it may. */
export type Who = { sessionId: string; name: string; parents: readonly string[] };

type Leave = {
  machine: string;
  sessionId: string;
  workspaceId: string;
  sites: Map<string, Until>;
  /** For any site. */
  any: Until | null;
};

/** The sessions one belongs with: its own, and those above it. */
export const kinOf = ({ sessionId, parents }: Pick<Who, "sessionId" | "parents">): string[] => [sessionId, ...parents];

type Wish = { workspaceId: string; site: string; /** It is on this computer or its network, which leave for any site does not cover for another machine's agents. */ near: boolean };

export function createLeaves(now: () => number = Date.now) {
  const leaves = new Map<string, Leave>();
  const keyOf = (machine: string, sessionId: string, workspaceId: string) => `${machine}\n${sessionId}\n${workspaceId}`;

  const expire = () => {
    const at = now();
    for (const [key, leave] of leaves) {
      for (const [site, until] of leave.sites) if (until.at <= at) leave.sites.delete(site);
      if (leave.any && leave.any.at <= at) leave.any = null;
      if (!leave.any && leave.sites.size === 0) leaves.delete(key);
    }
  };

  const covering = (machine: string, who: Pick<Who, "sessionId" | "parents">, { workspaceId, site, near }: Wish): { leave: Leave; by: "site" | "any" } | null => {
    expire();
    for (const id of kinOf(who)) {
      const leave = leaves.get(keyOf(machine, id, workspaceId));
      if (leave?.sites.has(site)) return { leave, by: "site" };
      if (leave?.any && !(near && machine !== "local")) return { leave, by: "any" };
    }
    return null;
  };

  return {
    /** The person said yes, for a site or for any. */
    give: (machine: string, sessionId: string, workspaceId: string, site: string, any: boolean) => {
      const key = keyOf(machine, sessionId, workspaceId);
      const leave = leaves.get(key) ?? { machine, sessionId, workspaceId, sites: new Map<string, Until>(), any: null };
      leaves.set(key, leave);
      leave.sites.set(site, { at: now() + LEAVE_MS, most: now() + LEAVE_MOST_MS });
      if (any) leave.any = { at: now() + LEAVE_MS, most: now() + LEAVE_MOST_MS };
    },
    /** Whether it may, with leave of its own or of one above it. */
    has: (machine: string, who: Pick<Who, "sessionId" | "parents">, wish: Wish): boolean => covering(machine, who, wish) !== null,
    /** It is using what it was let: the time starts again, up to the most there is. */
    use: (machine: string, who: Pick<Who, "sessionId" | "parents">, wish: Wish) => {
      const found = covering(machine, who, wish);
      if (!found) return;
      const until = found.by === "any" ? found.leave.any! : found.leave.sites.get(wish.site)!;
      until.at = Math.min(now() + LEAVE_MS, until.most);
    },
    /** Those of a machine that may see a page. None sees one that is no site. */
    seenBy: (machine: string, workspaceId: string, url: string): string[] => {
      expire();
      const site = siteOf(url);
      if (!site) return [];
      return [...leaves.values()].flatMap((leave) => (leave.machine === machine && leave.workspaceId === workspaceId && (leave.any !== null || leave.sites.has(site)) ? [leave.sessionId] : []));
    },
    /** All that these sessions had is over. */
    drop: (machine: string, sessions: ReadonlySet<string>) => {
      for (const [key, leave] of leaves) if (leave.machine === machine && sessions.has(leave.sessionId)) leaves.delete(key);
    },
    clear: () => leaves.clear(),
    /** When the first of them ends; Infinity for none. */
    nextEnd: (): number => Math.min(...[...leaves.values()].flatMap(({ sites, any }) => [...sites.values(), ...(any ? [any] : [])].map((until) => until.at))),
    list: (): AgentLeave[] => {
      expire();
      return [...leaves.values()].map(({ machine, sessionId, workspaceId, sites, any }) => ({ machine, sessionId, workspaceId, sites: [...sites.keys()], any: any !== null }));
    },
  };
}

export type Leaves = ReturnType<typeof createLeaves>;
