import { create } from "zustand";
import { persist } from "./persist";
import { newIdOf } from "../lib/client/registry";
import { fileKey, type FilePlace } from "../lib/filePlace";
import { onSessionsGone, onSessionsWhole, useSessions } from "./sessions";
import { stripOf, useTabs, type Place, type Strip, type Tab, type TabSide } from "./tabs";
import { isHidden } from "./unsaid";

/** Something the person opened: its kind, and what says which it is. A site, by its address, would be one more. */
export type Recent = { kind: "session"; id: string } | { kind: "place"; id: Place } | ({ kind: "file"; id: string } & FilePlace);

export const recentKey = ({ kind, id }: Recent) => `${kind}:${id}`;

/** What a tab is remembered as. A new tab is not. */
export function recentOf(tab: Tab): Recent | null {
  if (tab.kind === "session") return { kind: "session", id: tab.sessionId };
  if (tab.kind === "place") return { kind: "place", id: tab.place };
  // One that was only looked at is not remembered: they would leave no room for the chats.
  if (tab.kind === "file" && !tab.passing) return { kind: "file", id: fileKey(tab), envId: tab.envId, path: tab.path };
  return null;
}

type Recents = {
  /** By workspace, the last opened first. What is open now is in it too: whoever shows it leaves that out. */
  lists: Record<string, readonly Recent[]>;
};

/** How many are remembered in a workspace. */
const REMEMBERED = 30;

/** Kept in this window, as its tabs are. */
export const useRecents = create<Recents>()(persist((): Recents => ({ lists: {} }), { name: "crew:recents", version: 1 }));

/**
 * The tab the person went to in a strip, if that is what changed. Not one that shows because the open one closed or left: nobody asked
 * for it. An open new tab goes when another takes its place, and that one was asked for.
 */
function wentIn(before: Strip, now: Strip): Tab | null {
  const from = before.tabs.find((tab) => tab.key === before.active);
  const to = now.tabs.find((tab) => tab.key === now.active);
  if (!to || to.key === from?.key) return null;
  const stays = now.tabs.some((tab) => tab.key === from?.key);
  const replaced = from?.kind === "new" && !before.tabs.some((tab) => tab.key === to.key);
  return stays || replaced ? to : null;
}

type Pair = Record<TabSide, Strip>;
const SIDES = ["middle", "right"] as const;

/** The list after a change of the workspace's tabs: what the person went to comes first. `exists`: whether a chat still is. */
export function recentsAfter(list: readonly Recent[], before: Pair, now: Pair, exists: (sessionId: string) => boolean): readonly Recent[] {
  const known = new Set(list.map(recentKey));
  const open = new Set(SIDES.flatMap((side) => now[side].tabs.map((tab) => tab.key)));
  const went = SIDES.flatMap((side) => wentIn(before[side], now[side]) ?? [])
    .flatMap((tab) => recentOf(tab) ?? [])
    // Nothing was said in it: it is nowhere but in its tab.
    .filter((one) => one.kind !== "session" || !isHidden(one.id));
  // Closed without having gone to it since the window remembers. A chat's tab also closes because the chat was deleted.
  const closed = SIDES.flatMap((side) => before[side].tabs.filter((tab) => !open.has(tab.key)))
    .flatMap((tab) => recentOf(tab) ?? [])
    .filter((one) => !known.has(recentKey(one)) && (one.kind !== "session" || exists(one.id)));
  if (went.length + closed.length === 0) return list;
  const first = new Map([...went, ...closed].map((one) => [recentKey(one), one]));
  return [...first.values(), ...list.filter((one) => !first.has(recentKey(one)))].slice(0, REMEMBERED);
}

const listOf = (workspaceId: string): readonly Recent[] => useRecents.getState().lists[workspaceId] ?? [];

function change(workspaceId: string, to: (list: readonly Recent[]) => readonly Recent[]) {
  const list = listOf(workspaceId);
  const next = to(list);
  if (next !== list) useRecents.setState(({ lists }) => ({ lists: { ...lists, [workspaceId]: next } }));
}

/** Without the chats that no longer are. */
function forget(workspaceId: string, gone: (sessionId: string) => boolean) {
  const dead = (one: Recent) => one.kind === "session" && gone(one.id);
  change(workspaceId, (list) => (list.some(dead) ? list.filter((one) => !dead(one)) : list));
}

/** Two workspaces are one: `into`'s, then those only `from` had. */
function join(from: string, into: string) {
  const moving = listOf(from);
  useRecents.setState(({ lists: { [from]: _, ...lists } }) => ({ lists }));
  change(into, (list) => {
    const known = new Set(list.map(recentKey));
    return [...list, ...moving.filter((one) => !known.has(recentKey(one)))].slice(0, REMEMBERED);
  });
}

type TabsState = ReturnType<typeof useTabs.getState>;
const pairOf = (state: TabsState, workspaceId: string): Pair => ({ middle: stripOf(state, workspaceId, "middle"), right: stripOf(state, workspaceId, "right") });

export function startRecents() {
  useTabs.subscribe((now, before) => {
    if (now.strips === before.strips) return;
    // A workspace that goes by another id took its tabs there.
    for (const id of Object.keys(before.strips)) {
      const into = now.strips[id] ? null : newIdOf(id);
      if (into) join(id, into);
    }
    const { rows } = useSessions.getState();
    for (const id of Object.keys(now.strips)) {
      if (now.strips[id] !== before.strips[id]) change(id, (list) => recentsAfter(list, pairOf(before, id), pairOf(now, id), (session) => Boolean(rows[session]) && !isHidden(session)));
    }
  });
  onSessionsGone((ids) => {
    for (const workspaceId of Object.keys(useRecents.getState().lists)) forget(workspaceId, (id) => ids.has(id));
  });
  // Deleted while the window was closed: nobody said so, but it is not among the ones there are.
  onSessionsWhole((workspaceId, ids) => forget(workspaceId, (id) => !ids.has(id)));
}
