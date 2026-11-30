import type { BrowserAccess, BrowserAccessRequest, BrowserGrant } from "../protocol";
import { defineSetting } from "../settingsEngine/define";

/**
 * Who may use the person's own browser (their tabs and sign-ins), as each
 * daemon announces it: requests waiting on the person, and the grants they
 * gave. Every daemon the window reaches keeps its own; the store holds them
 * all, each tagged with the machine it came from, which is where its answer
 * goes. Free of DOM, so it is tested alone.
 */

export type AccessRequest = BrowserAccessRequest & { env: string };
export type AccessGrant = BrowserGrant & { env: string };

export type AccessStore = {
  /** Oldest first: whoever has waited longest comes first. The same array until something changes. */
  requests(): readonly AccessRequest[];
  grants(): readonly AccessGrant[];
  /**
   * One daemon's whole state, unless one numbered higher already came from
   * it: an event can overtake the reply to a list request.
   */
  set(access: BrowserAccess, env: string): void;
  /**
   * The daemon went away or came back: what it said before counts for
   * nothing, and its next list is taken whatever its number, as a restarted
   * daemon may count from scratch.
   */
  forget(env: string): void;
  /** Answered here: off the screen at once, before the daemon's list says so. */
  drop(env: string, requestId: string): void;
  /** The answer never got there: the request shows again. */
  restore(env: string, requestId: string): void;
  subscribe(cb: () => void): () => void;
};

export function createAccessStore(): AccessStore {
  const bySource = new Map<string, BrowserAccess>();
  const newest = new Map<string, number>();
  const dropped = new Set<string>();
  let requests: readonly AccessRequest[] = [];
  let grants: readonly AccessGrant[] = [];
  const listeners = new Set<() => void>();

  const key = (env: string, id: string) => `${env}\n${id}`;
  const rebuild = () => {
    const nextRequests: AccessRequest[] = [];
    const nextGrants: AccessGrant[] = [];
    for (const [env, access] of bySource) {
      for (const request of access.requests) if (!dropped.has(key(env, request.id))) nextRequests.push({ ...request, env });
      for (const grant of access.grants) nextGrants.push({ ...grant, env });
    }
    nextRequests.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    nextGrants.sort((a, b) => a.sessionName.localeCompare(b.sessionName) || a.sessionId.localeCompare(b.sessionId));
    requests = nextRequests;
    grants = nextGrants;
    for (const cb of listeners) cb();
  };

  return {
    requests: () => requests,
    grants: () => grants,
    set: (access, env) => {
      if (access.seq < (newest.get(env) ?? Number.NEGATIVE_INFINITY)) return;
      newest.set(env, access.seq);
      bySource.set(env, access);
      // A request the daemon no longer lists needs no memory of being answered here.
      const live = new Set(access.requests.map((request) => key(env, request.id)));
      for (const id of dropped) if (id.startsWith(`${env}\n`) && !live.has(id)) dropped.delete(id);
      rebuild();
    },
    forget: (env) => {
      newest.delete(env);
      if (!bySource.delete(env)) return;
      rebuild();
    },
    drop: (env, requestId) => {
      dropped.add(key(env, requestId));
      rebuild();
    },
    restore: (env, requestId) => {
      if (dropped.delete(key(env, requestId))) rebuild();
    },
    subscribe: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}

export const access = createAccessStore();

/** Whether agents may use the person's browser: asked each time, always, or never. */
export type UserAccess = "ask" | "always" | "never";

const MODES: readonly UserAccess[] = ["ask", "always", "never"];

function parseMode(raw: string | null): UserAccess | null {
  const value = raw?.trim().replace(/^"|"$/g, "");
  return MODES.find((mode) => mode === value) ?? null;
}

/**
 * Everywhere. The daemon reads the same
 * key (`ACCESS_KEY`), as a bare word.
 */
export const userAccessSetting = defineSetting<UserAccess>({
  key: "browser.user_access",
  scope: "global",
  fallback: "ask",
  parse: (raw) => parseMode(raw) ?? "ask",
  format: (mode) => mode,
});

/** "github.com", or the URL as it is when it does not parse. */
export function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url;
  }
}

/** "1:42": the seconds left, for a countdown about to run out. */
export function clockLeft(until: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
