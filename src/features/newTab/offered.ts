import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { fuzzyMatch } from "../../lib/fuzzy";
import { holdOrder, sameList } from "../../state/arrange";
import { recentKey, recentOf, useRecents, type Recent } from "../../state/recents";
import { useSessions } from "../../state/sessions";
import { placesIn } from "../../state/machineCan";
import { PLACES, stripOf, useTabs, type Place } from "../../state/tabs";

/** How many are offered before the person types, and after. */
const RECENT = 6;
const FOUND = 20;

type SessionsState = ReturnType<typeof useSessions.getState>;

/** The workspace's bots and sessions, the last one to move first. */
function chatsOf({ lists, rows }: SessionsState, workspaceId: string) {
  const list = lists[workspaceId];
  return [...(list?.sessions ?? []), ...(list?.bots ?? [])].flatMap((id) => rows[id] ?? []).toSorted((a, b) => b.updatedAt - a.updatedAt);
}

const NONE: readonly Recent[] = [];

/**
 * What the person opened last and is not open now, then the chats that moved last. While `hold`, what is there keeps its place, so no
 * row moves from under the pointer.
 */
export function useRecent(workspaceId: string, hold: boolean): Recent[] {
  const list = useRecents((state) => state.lists[workspaceId] ?? NONE);
  const open = useTabs(
    useShallow((state) => (["middle", "right"] as const).flatMap((side) => stripOf(state, workspaceId, side).tabs.flatMap((tab) => recentOf(tab) ?? []).map(recentKey))),
  );
  // Nothing until the sessions are there: the places alone would show first, as if they were all.
  const kept = useSessions(
    useShallow((state) => (state.lists[workspaceId] ? list.filter((one) => !open.includes(recentKey(one)) && (one.kind !== "session" || state.rows[one.id])).slice(0, RECENT) : NONE)),
  );
  const skip = new Set([...open, ...kept.map(recentKey)]);
  const moved = useSessions(
    useShallow((state) => {
      if (kept.length === RECENT) return [];
      const ids = chatsOf(state, workspaceId).map((row) => row.id);
      return ids.filter((id) => !skip.has(recentKey({ kind: "session", id }))).slice(0, RECENT - kept.length);
    }),
  );
  const now = new Map([...kept, ...moved.map((id): Recent => ({ kind: "session", id }))].map((one) => [recentKey(one), one]));
  const order = useHeld([...now.keys()], hold);
  return order.flatMap((key) => now.get(key) ?? []);
}

function useHeld(keys: string[], hold: boolean): string[] {
  const [held, setHeld] = useState<string[] | null>(null);
  if (hold && !held) setHeld(keys);
  if (!hold && held) setHeld(null);
  return hold && held ? sameList(keys, holdOrder(held, keys)) : keys;
}

/** The ids of those whose name has the query, the closest first; the same order as given among equals. */
export function find(query: string, named: readonly { id: string; name: string }[]): string[] {
  return named
    .flatMap(({ id, name }) => {
      const hit = fuzzyMatch(query, name);
      return hit ? [{ id, score: hit.score }] : [];
    })
    .toSorted((a, b) => b.score - a.score)
    .slice(0, FOUND)
    .map(({ id }) => id);
}

const isPlace = (id: string): id is Place => (PLACES as readonly string[]).includes(id);

/** The workspace's places, bots and sessions with that name, open or not. */
export function useFound(workspaceId: string, query: string, places: Record<Place, { name: string }>): Recent[] {
  const ids = useSessions(
    useShallow((state) => (query ? find(query, [...placesIn(workspaceId).map((id) => ({ id, name: places[id].name })), ...chatsOf(state, workspaceId)]) : [])),
  );
  return ids.map((id) => (isPlace(id) ? { kind: "place", id } : { kind: "session", id }));
}
