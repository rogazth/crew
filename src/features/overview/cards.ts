import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { envsOf } from "../../lib/client/registry";
import { LITTLE } from "../../lib/plans";
import { holdOrder, lightOf } from "../../state/arrange";
import { isInFront, onFront } from "../../state/front";
import { hadCards } from "../../state/hadCards";
import { useMadeFiles } from "../../state/madeFiles";
import { useLeft, usePlans } from "../../state/plans";
import { useRoutines } from "../../state/routines";
import { sessionRoutineOf, useSessionRoutineIds } from "../../state/sessionRoutines";
import { useSessions } from "../../state/sessions";
import { isHidden } from "../../state/unsaid";
import { KINDS, type Kind } from "./compose";

/** What each card has, by id. One with nothing is not there. */
export type Cards = Record<Kind, readonly string[]>;
type Rows = ReturnType<typeof useSessions.getState>["rows"];

/** Nobody goes through more than this here. */
const MOST = 50;
const COMING = 3;
const SOON_MS = 7 * 86_400_000;

const whenOf = (rows: Rows, id: string): number => rows[id]!.lastMessage?.at ?? rows[id]!.updatedAt;

/** Now, read again when the person comes back to the window: it may have been open all night. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => onFront(() => isInFront() && setNow((was) => (Date.now() - was > 60_000 ? Date.now() : was))), []);
  return now;
}

function useComing(workspaceId: string, now: number): string[] {
  const bots = useRoutines(
    useShallow(({ rows, lists }) =>
      (lists[workspaceId] ?? []).flatMap(({ ids }) => ids.flatMap((id) => (rows[id]?.enabled && rows[id].nextRunAt ? [`${rows[id].nextRunAt} ${id}`] : []))),
    ),
  );
  const others = useSessionRoutineIds(workspaceId).flatMap((id) => {
    const one = sessionRoutineOf(id);
    return one?.enabled && one.nextRunAt ? [`${one.nextRunAt} ${id}`] : [];
  });
  return [...bots, ...others]
    .map((one) => ({ at: Number(one.split(" ", 1)[0]), id: one.slice(one.indexOf(" ") + 1) }))
    .filter(({ at }) => at > now && at < now + SOON_MS)
    .toSorted((a, b) => a.at - b.at)
    .slice(0, COMING)
    .map(({ id }) => id);
}

/** What there is to say now, and of which cards nobody knows yet. */
function useCards(workspaceId: string, now: number): { cards: Cards; unknown: readonly Kind[] } {
  const waiting = useSessions(
    useShallow(({ rows, lights }) =>
      Object.values(rows)
        // Only the chats at the head of a line have a light: what a subagent needs of the person is asked there.
        .filter((row) => row.workspaceId === workspaceId && lights[row.id] === "asks" && !isHidden(row.id))
        .toSorted((a, b) => a.updatedAt - b.updatedAt)
        .map(({ id }) => id),
    ),
  );
  const away = useSessions(
    useShallow(({ rows, lists }) => {
      const { bots = [], sessions = [] } = lists[workspaceId] ?? {};
      return [...bots, ...sessions]
        .filter((id) => rows[id] && ["unread", "stopped"].includes(lightOf(rows[id]) ?? ""))
        .toSorted((a, b) => whenOf(rows, b) - whenOf(rows, a))
        .slice(0, MOST);
    }),
  );
  const files = useMadeFiles(useShallow((state) => (state[workspaceId] ?? []).map(({ key }) => key)));
  const coming = useComing(workspaceId, now);
  const left = useLeft(workspaceId, now);
  const others = waiting.length + away.length + files.length + coming.length > 0;
  // How much is left is not of this workspace: alone, it is said only when there is little.
  const usage = others || left.some((one) => one.left <= LITTLE) ? left.map(({ key }) => key) : [];

  const listed = useSessions((state) => state.lists[workspaceId] !== undefined);
  const filed = useMadeFiles((state) => state[workspaceId] !== undefined);
  const planned = useRoutines((state) => state.lists[workspaceId]?.every(({ state }) => state !== "loading") ?? false);
  const measured = usePlans((state) => envsOf(workspaceId).some((envId) => state[envId]));
  const known: Record<Kind, boolean> = { waiting: listed, away: listed, files: filed, coming: planned, usage: measured };
  return { cards: { waiting, away, files, coming, usage }, unknown: KINDS.filter((kind) => !known[kind]) };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, at) => id === b[at]);

/**
 * What is shown once there is something else to say. Rows keep their places, and what is new goes after them. While the person is `using` the
 * cards nothing goes and no card comes: what was answered stays as it was answered.
 */
export function shownAfter(held: Cards, now: Cards, using: boolean): Cards {
  const next = Object.fromEntries(
    KINDS.map((kind) => {
      if (using) {
        const known = new Set(held[kind]);
        const more = kind === "waiting" || kind === "away" ? now[kind].filter((id) => !known.has(id)) : [];
        return [kind, held[kind].length > 0 && more.length > 0 ? [...held[kind], ...more] : held[kind]];
      }
      const rows = kind === "waiting" || kind === "away" ? holdOrder(held[kind], now[kind]) : now[kind];
      return [kind, same(held[kind], rows) ? held[kind] : rows];
    }),
  ) as Cards;
  return KINDS.every((kind) => next[kind] === held[kind]) ? held : next;
}

/** What is not known by then is waited for no more. */
const PATIENCE_MS = 400;

/**
 * What the page shows: at once when all is known, or together with the rest a moment later. `late`: it was not there as the page opened. `soon`: what
 * takes longer than that, and was there the last time.
 */
export function useShown(workspaceId: string, now: number, using: boolean): { cards: Cards | null; late: boolean; soon: readonly Kind[]; clear: (kind: Kind) => void } {
  const { cards, unknown } = useCards(workspaceId, now);
  const known = unknown.length === 0;
  const [had] = useState(() => hadCards(workspaceId));
  const [held, setHeld] = useState<Cards | null>(known ? cards : null);
  const [late] = useState(!known);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOver(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);
  const next = held ? shownAfter(held, cards, using) : known || over ? cards : null;
  if (next !== held) setHeld(next);
  // The person is done with a card: it goes though they are on it.
  const clear = (kind: Kind) => setHeld((held) => held && { ...held, [kind]: [] });
  return { cards: next, late, soon: unknown.filter((kind) => had.includes(kind)), clear };
}
