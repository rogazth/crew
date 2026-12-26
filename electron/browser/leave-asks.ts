/**
 * What main asks the person itself, for a call that came without the leave it needs: their card is drawn by the window, and only what they
 * press there answers it. Several calls of a session for the same thing wait on one card.
 */

import { randomUUID } from "node:crypto";
import type { LeaveAnswer, LeaveAsk } from "../../src/lib/browser/bridge";

/** What came of it. `later`: nobody answered while the call could wait; the card stays. `unknown`: the window has no such session. */
export type Asked = LeaveAnswer | "unknown" | "later";
export type Asking = Omit<LeaveAsk, "id" | "createdAt">;

/** An unanswered card nobody waits on any more stays this long, for the agent to call again. */
const LEFT_MS = 2 * 60_000;
/** After a no, the same thing is no by itself for this long, or until its next turn: an agent that insists does not get to ask over and over. */
const NO_MS = 30_000;
/** One that goes on asking for what it was told no this many times, a turn after another, is told so without a card for this long. */
const NOS = 3;
const TIRED_MS = 10 * 60_000;
/** Cards one machine may have up at once. */
const MOST = 4;

type Open = { ask: LeaveAsk; key: string; waiting: Set<(answer: Asked) => void>; left?: ReturnType<typeof setTimeout> | undefined };

const keyOf = ({ machine, sessionId, workspaceId, site, tab, why, signsIn }: Asking) => [machine, sessionId, workspaceId, site, why === "used" ? tab : "", why, signsIn].join("\n");

export function createAsks(changed: () => void, now: () => number = Date.now) {
  const open = new Map<string, Open>();
  const refused = new Map<string, { at: number; times: number }>();

  const close = (entry: Open, answer: Asked) => {
    if (!open.delete(entry.ask.id)) return;
    clearTimeout(entry.left);
    for (const tell of entry.waiting) tell(answer);
    changed();
  };

  return {
    list: (): LeaveAsk[] => [...open.values()].map(({ ask }) => ask),
    /** Waits for the person as long as the call may. `signal`: its crewd took the call back. `began`: when its turn did, if that is known. */
    ask: (asking: Asking, waitMs: number, signal: AbortSignal, { began = null, stays = true }: { began?: number | null; /** Its card is there for the next call, once this one gave up. */ stays?: boolean } = {}): Promise<Asked> => {
      const key = keyOf(asking);
      const no = refused.get(key);
      const since = no ? now() - no.at : Infinity;
      if (no && (no.times >= NOS ? since < TIRED_MS : since < NO_MS && (began === null || began <= no.at))) return Promise.resolve("deny");
      if (since >= TIRED_MS) refused.delete(key);
      let entry = [...open.values()].find((one) => one.key === key);
      if (!entry) {
        if ([...open.values()].filter(({ ask }) => ask.machine === asking.machine).length >= MOST) return Promise.resolve("later");
        entry = { key, ask: { ...asking, id: randomUUID(), createdAt: now() }, waiting: new Set() };
        open.set(entry.ask.id, entry);
        changed();
      }
      const mine = entry;
      clearTimeout(mine.left);
      return new Promise((resolve) => {
        const done = (answer: Asked) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", give);
          mine.waiting.delete(done);
          resolve(answer);
          if (mine.waiting.size > 0 || !open.has(mine.ask.id)) return;
          if (stays) mine.left = setTimeout(() => close(mine, "later"), LEFT_MS);
          else close(mine, "later");
        };
        const give = () => done("later");
        const timer = setTimeout(give, waitMs);
        signal.addEventListener("abort", give, { once: true });
        mine.waiting.add(done);
        if (signal.aborted) give();
      });
    },
    /** What it was, for who writes down the yes. */
    get: (id: string): LeaveAsk | null => open.get(id)?.ask ?? null,
    answer: (id: string, answer: LeaveAnswer | "unknown"): boolean => {
      const entry = open.get(id);
      if (!entry) return false;
      if (answer === "deny") refused.set(entry.key, { at: now(), times: (refused.get(entry.key)?.times ?? 0) + 1 });
      else if (answer !== "unknown") refused.delete(entry.key);
      close(entry, answer);
      return true;
    },
    /** Nobody asks these any more: their sessions were stopped, or their turns ended. */
    drop: (theirs: (ask: LeaveAsk) => boolean) => {
      for (const entry of [...open.values()]) if (theirs(entry.ask)) close(entry, "later");
    },
  };
}

export type Asks = ReturnType<typeof createAsks>;
