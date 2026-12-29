/**
 * What main asks the person itself, for a call that came without the leave it needs: their card is drawn by the window, and only what they
 * press there answers it. Several calls of a session for the same thing wait on one card.
 */

import { randomUUID } from "node:crypto";
import { answersToo, type LeaveAnswer, type LeaveAsk, type LeaveNo } from "../../src/lib/browser/bridge";

/** What came of it. `later`: nobody answered while the call could wait; the card stays. `unknown`: the window has no such session. */
export type Asked = LeaveAnswer | "unknown" | "later";
export type Asking = Omit<LeaveAsk, "id" | "createdAt">;

/** An unanswered card nobody waits on any more stays this long, for the agent to call again. */
const LEFT_MS = 2 * 60_000;
/** Cards one machine may have up at once. */
const MOST = 4;

type Open = { ask: LeaveAsk; key: string; kin: readonly string[]; waiting: Set<(answer: Asked) => void>; left?: ReturnType<typeof setTimeout> | undefined };

const keyOf = ({ machine, sessionId, workspaceId, site, tab, why, signsIn }: Asking) => [machine, sessionId, workspaceId, site, why === "used" ? tab : "", why, signsIn].join("\n");
/** A no is to the chat it was asked in, which is that of whoever started the session: another that is started for it asks nothing new. */
const noOf = ({ machine, workspaceId, site, tab, why, signsIn }: Omit<LeaveNo, "chat">, kin: readonly string[]): LeaveNo => ({ machine, chat: kin.at(-1)!, workspaceId, site, tab: why === "used" ? tab : null, why, signsIn });

export function createAsks(changed: () => void, now: () => number = Date.now) {
  const open = new Map<string, Open>();
  /** What the person said no to, and whose it was: it stands until they write to one of those again. */
  const refused = new Map<string, { no: LeaveNo; kin: readonly string[] }>();
  const refuse = (no: LeaveNo, kin: readonly string[]) => void refused.set(JSON.stringify(no), { no, kin });

  const close = (entry: Open, answer: Asked) => {
    if (!open.delete(entry.ask.id)) return;
    clearTimeout(entry.left);
    for (const tell of entry.waiting) tell(answer);
    changed();
  };

  return {
    list: (): LeaveAsk[] => [...open.values()].map(({ ask }) => ask),
    nos: (): LeaveNo[] => [...refused.values()].map(({ no }) => no),
    /** Waits for the person as long as the call may. `kin`: the session and whoever started it, the nearest first. `signal`: its crewd took the call back. `stays`: its card is there for the next call, once this one gave up. */
    ask: (asking: Asking, kin: readonly string[], waitMs: number, signal: AbortSignal, stays = true): Promise<Asked> => {
      const mineNo = noOf(asking, kin);
      if ([...refused.values()].some(({ no }) => answersToo(no, mineNo))) return Promise.resolve("deny");
      const key = keyOf(asking);
      let entry = [...open.values()].find((one) => one.key === key);
      if (!entry) {
        if ([...open.values()].filter(({ ask }) => ask.machine === asking.machine).length >= MOST) return Promise.resolve("later");
        entry = { key, kin, ask: { ...asking, id: randomUUID(), createdAt: now() }, waiting: new Set() };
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
      if (answer !== "deny") {
        close(entry, answer);
        return true;
      }
      const no = noOf(entry.ask, entry.kin);
      refuse(no, entry.kin);
      // Others of the same chat may wait for the same.
      for (const other of [...open.values()]) if (answersToo(no, noOf(other.ask, other.kin))) close(other, "deny");
      return true;
    },
    /** The person said no to what a crewd asked. */
    refuse: (no: Omit<LeaveNo, "chat">, kin: readonly string[]) => {
      refuse(noOf(no, kin), kin);
      changed();
    },
    /** The person wrote to these, of that machine: what they said no to there may be asked again. */
    wrote: (machine: string, sessions: ReadonlySet<string>) => {
      for (const [key, { no, kin }] of refused) if (no.machine === machine && kin.some((id) => sessions.has(id))) refused.delete(key);
      changed();
    },
    /** Nobody asks these any more: their sessions were stopped, or their turns ended. */
    drop: (theirs: (ask: LeaveAsk) => boolean) => {
      for (const entry of [...open.values()]) if (theirs(entry.ask)) close(entry, "later");
    },
  };
}

export type Asks = ReturnType<typeof createAsks>;
