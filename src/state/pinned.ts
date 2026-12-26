import { create } from "zustand";
import { client } from "../lib/client";
import { putAfter } from "./arrange";
import { orderBots, useSessions } from "./sessions";

/** The bots each workspace features over its list, in their order. Missing until it is read. */
export const usePinned = create<Record<string, string[]>>()(() => ({}));

/** Under the name of the workspace's order, which crewd takes along when two workspaces become one. */
const keyOf = (workspaceId: string) => `session_order:${workspaceId}:pinned`;
/** Those whose list crewd answered: only over a known one is another kept. */
const read = new Set<string>();

/** Asked each time a workspace is shown: another window may have changed it. */
export async function readPinned(workspaceId: string) {
  const held = usePinned.getState()[workspaceId];
  const raw = await client.request<string | null>("state_get", { key: keyOf(workspaceId) }).catch(() => undefined);
  // Changed here while the answer was on its way.
  if (usePinned.getState()[workspaceId] !== held) return;
  if (raw !== undefined) read.add(workspaceId);
  const ids = raw === undefined ? (held ?? []) : listIn(raw);
  if (held?.join() !== ids.join()) usePinned.setState({ [workspaceId]: ids });
}

function listIn(raw: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Where a bot goes: among the featured or in the list, right after another (null: the first). With no `after`, last among the featured,
 *  or where it was in the list. */
export type Place = { pinned: boolean; after?: string | null };

export async function placeBot(workspaceId: string, id: string, { pinned, after }: Place) {
  if (!read.has(workspaceId)) await readPinned(workspaceId);
  const held = usePinned.getState()[workspaceId] ?? [];
  const next = pinned ? putAfter(held, id, after === undefined ? (held.findLast((other) => other !== id) ?? null) : after) : held.filter((other) => other !== id);
  if (next.join() !== held.join()) {
    usePinned.setState({ [workspaceId]: next });
    if (read.has(workspaceId)) void client.request("state_set", { key: keyOf(workspaceId), value: JSON.stringify(next) }).catch(() => {});
  }
  const bots = useSessions.getState().lists[workspaceId]?.bots;
  if (!pinned && after !== undefined && bots) void orderBots(workspaceId, putAfter(bots, id, after));
}
