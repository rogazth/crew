import { apart } from "../../lib/apart";
import { envOfSession } from "../../lib/client/registry";
import type { SearchHit } from "../../lib/protocol";
import { ago } from "../../lib/time";
import type { Session } from "../../lib/types";
import { lineOf } from "../../state/arrange";
import { machineName } from "../../state/machines";
import { thingsNow } from "../../state/paletteThings";
import { recentKey, useRecents } from "../../state/recents";
import { useSessions } from "../../state/sessions";
import { showMessage } from "../../state/transcripts";
import { placesIn } from "../../state/machineCan";
import { activeTab, stripOf, useTabs, type TabSide } from "../../state/tabs";
import { useWorkspaces } from "../../state/workspaces";
import { chatNow, newNow, windowNow } from "./actions";
import { goToChat, goToPlace, goToThing, goToWorkspace } from "./go";
import type { Group, Item, Window } from "./item";
import { rank, type Found } from "./rank";
import { excerptOf, type Run } from "../../lib/runs";

const RECENT = 6;
/** Few enough for the messages under them to be seen. */
const FOUND = 8;
const SAID = 20;

/** What is in the list for a query, and the keys of all there was to find when it was looked for. */
export type Look = { groups: Group[]; known: ReadonlySet<string> };

/** Read when it is asked for: nothing in the list moves by itself while the person looks at it. */
export function look(query: string, window: Window): Look {
  const all = everything(window);
  return { groups: query ? [{ label: null, items: best(query, all) }] : offered(window), known: new Set(all.map(({ key }) => key)) };
}

/** The same look with what has come since, as from a machine that connects late: each after those of its group, which stay where they are. */
export function lookAgain(held: Look, query: string, window: Window): Look {
  if (everything(window).every(({ key }) => held.known.has(key))) return held;
  const now = look(query, window);
  const groups = now.groups.map(({ label, items }) => {
    const before = held.groups.find((group) => group.label === label)?.items ?? [];
    const all = [...before, ...items.filter(({ key }) => !held.known.has(key))];
    return { label, items: label === "Recent" ? all.slice(0, RECENT) : all };
  });
  return { groups, known: new Set([...held.known, ...now.known]) };
}

/** The group that can be tiles: the first, when there is something in it. */
export const NEW = "New";

/** Each group is of one kind: things, that have their picture, or what is done to what is there, that has an icon. */
function offered(window: Window): Group[] {
  const { activeId } = useWorkspaces.getState();
  return [
    { label: NEW, items: newNow(window) },
    { label: "This chat", items: chatNow() },
    { label: "Go to", items: places(window) },
    { label: "Recent", items: activeId ? tellApart(recent(activeId)) : [] },
    { label: "Workspaces", items: workspaces() },
    { label: "Window", items: windowNow() },
  ];
}

const everything = (window: Window): Item[] => [...places(window), ...chats(), ...workspaces(), ...things(), ...newNow(window), ...chatNow(), ...windowNow()];

/** Those with that name in every workspace, the best first. */
const best = (query: string, all: readonly Item[]): Found[] => tellApart(rank(query, all, FOUND));

export type Said = Item & { excerpt: Run[] };

/** The chats where it was said, each with the line. */
export function saidIn(hits: readonly SearchHit[]): Said[] {
  const known = new Map(chats().map((item) => [item.key, item]));
  return hits
    .flatMap(({ sessionId, snippet, pos }) => {
      const chat = known.get(chatKey(sessionId));
      if (!chat || !("go" in chat.does)) return [];
      const { go } = chat.does;
      return [{ ...chat, key: `said:${sessionId}`, excerpt: excerptOf(snippet), does: { go: (side?: TabSide) => (go(side), showMessage(sessionId, pos)) } }];
    })
    .slice(0, SAID);
}

const chatKey = (id: string) => `chat:${id}`;
const isHere = (workspaceId: string) => workspaceId === useWorkspaces.getState().activeId;

/** A workspace's name, for what is not in the one on screen. */
function elsewhere(workspaceId: string): string | undefined {
  return isHere(workspaceId) ? undefined : useWorkspaces.getState().list.find(({ id }) => id === workspaceId)?.name;
}

const chatItem = ({ id, name, workspaceId, updatedAt }: Session): Item => ({
  key: chatKey(id),
  lead: { chat: id },
  name,
  fact: elsewhere(workspaceId),
  does: { go: (side) => goToChat(workspaceId, id, side) },
  here: isHere(workspaceId),
  at: updatedAt,
});

/** The bots and sessions the sidebar lists, in every workspace: a subagent is in the chat that started it. */
function chats(): Item[] {
  const { lists, rows } = useSessions.getState();
  return useWorkspaces.getState().list.flatMap(({ id }) => [...(lists[id]?.bots ?? []), ...(lists[id]?.sessions ?? [])].flatMap((chat) => (rows[chat] ? chatItem(rows[chat]) : [])));
}

/** The chats the person opened last, but for the one they are in, then those that moved last. The places are always there, under them. */
function recent(workspaceId: string): Item[] {
  const { lists, rows } = useSessions.getState();
  const tab = activeTab(stripOf(useTabs.getState(), workspaceId));
  const opened = (useRecents.getState().lists[workspaceId] ?? []).flatMap((one) => (one.kind === "session" ? one.id : []));
  const moved = [...(lists[workspaceId]?.sessions ?? []), ...(lists[workspaceId]?.bots ?? [])].toSorted((a, b) => (rows[b]?.updatedAt ?? 0) - (rows[a]?.updatedAt ?? 0));
  return [...new Set([...opened, ...moved])]
    .filter((id) => rows[id] && recentKey({ kind: "session", id }) !== tab.key)
    .slice(0, RECENT)
    .map((id) => chatItem(rows[id]!));
}

function places({ places }: Window): Item[] {
  const { activeId } = useWorkspaces.getState();
  if (!activeId) return [];
  return placesIn(activeId).map((place) => ({ key: `place:${place}`, lead: { thing: place }, name: places[place].name, does: { go: (side) => goToPlace(activeId, place, side) }, here: true }));
}

function workspaces(): Item[] {
  const others = useWorkspaces.getState().list.filter(({ id }) => !isHere(id));
  return others.map((workspace) => ({ key: `workspace:${workspace.id}`, lead: { workspace: workspace.id }, name: workspace.name, does: { go: () => goToWorkspace(workspace.id) } }));
}

function things(): Item[] {
  return thingsNow().map(({ id, name, workspaceId, place }) => ({
    key: `${place}:${id}`,
    lead: { thing: place },
    name,
    fact: elsewhere(workspaceId),
    does: { go: (side) => goToThing(workspaceId, place, id, side) },
    here: isHere(workspaceId),
  }));
}

const chatOf = ({ lead }: Item) => ("chat" in lead ? lead.chat : null);
const rowOf = (item: Item) => useSessions.getState().rows[chatOf(item)!];
/** Where a chat is, when it moved, or what was said last in it. */
const FACTS = [(item: Item) => machineName(envOfSession(chatOf(item)!)), ({ at = 0 }: Item) => ago(at), (item: Item) => {
  const row = rowOf(item);
  return row && lineOf(row);
}];

/** Chats that would read the same say what tells them apart. */
function tellApart<Row extends Item>(items: Row[]): Row[] {
  const chats = items.filter((item) => chatOf(item) !== null);
  const facts = apart(chats, ({ name, fact = "" }) => `${name}\0${fact}`, FACTS);
  const more = new Map(chats.flatMap((item, at) => (facts[at] ? [[item, facts[at]] as const] : [])));
  return items.map((item) => (more.has(item) ? { ...item, fact: [item.fact, more.get(item)].filter(Boolean).join(", ") } : item));
}
