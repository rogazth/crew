import { create } from "zustand";
import { client } from "../lib/client";
import { beside, holderOf, lookedFor, mayHide, nearest, phrasesOf, runsTogether, unmarked, withNewest } from "../lib/chatFind";
import type { Block } from "../lib/blocks";
import { isNoReply, NO_REPLY } from "../lib/noReply";
import { plainMentions } from "../lib/crewRefs";
import type { BlockRole, SearchHit, SearchQuery } from "../lib/protocol";
import { useSessions } from "./sessions";
import { settingsOpen } from "./settings";
import { activeTab, openSession, stripOf, useTabs } from "./tabs";
import { heldOf, onChat, readDrawn, seqOf } from "./transcripts";
import { useWorkspaces } from "./workspaces";

/**
 * ⌘F in a chat. crewd's index has the whole conversation, and the window a stretch of it, so it is the index that finds, and what it counts is
 * messages: it says which ones have the words, and not how many times. Thoughts, calls and what they printed are left out, as in the search
 * of all chats: they are folded away, and the index has only some of it. A message that has the words where they are not drawn does not count.
 */
export type Find = {
  query: string;
  /** Which time it was asked for, so the field is selected again. */
  asked: number;
  /** The messages that have it, by position, the oldest first. Null until it has looked. */
  hits: readonly number[] | null;
  /** The one that is shown. */
  at: number | null;
  /** Another one each time it is to be gone to. */
  goes: number;
  /** The way it was going. */
  way: 1 | -1;
};

/** By chat, while its bar is open. */
export const useFinds = create<Record<string, Find>>()(() => ({}));
export const findOf = (id: string): Find | undefined => useFinds.getState()[id];
const change = (id: string, next: Partial<Find>) => useFinds.setState((finds) => (finds[id] ? { [id]: { ...finds[id], ...next } } : finds));

/** A pause in typing, not a letter. */
const PAUSE_MS = 120;
/** While the chat goes on it is looked in again this often. crewd's index has what was said within 600 ms. */
const AGAIN_MS = 1_000;
/** The most crewd gives at once. */
const PAGE = 500;
/** How long a machine that does not answer is waited for, before looking in what is here. */
const PATIENCE_MS = 1_500;
/** How long the count waits to be sure of the messages that may not be drawn, and how many times more is read for it. */
const SURE_MS = 400;
const READS = 12;
/** A turn that ended in nothing to say hides what was noted in it, this many blocks up at most. */
const QUIET_TURN = 100;

const SAID: readonly BlockRole[] = ["user", "assistant", "system"];
type Hit = { pos: number; /** Its words may be nowhere on screen. */ doubt: boolean };

type Look = {
  timer: ReturnType<typeof setTimeout> | undefined;
  again: ReturnType<typeof setTimeout> | undefined;
  /** The latest one: an older one that comes back is dropped. */
  run: number;
  /** One for new words is on its way. */
  fresh: boolean;
  /** What had happened in the chat when it was last looked in, and whether it was quiet by then: the index has the last of it a little later. */
  seq: number;
  calm: boolean;
  /** The hits as crewd said them, with the ones that turn out not to be drawn. */
  told: Map<number, Hit>;
  /** What was read to be sure: the text that is drawn, or null for a block that is not. Whatever is looked for, it is the same. */
  read: Map<number, string | null>;
  /** Those that were gone to and were not there. */
  gone: Set<number>;
  stop: () => void;
};
const looks = new Map<string, Look>();

/** The chats that are drawn, and so can be looked in, with how their bar is asked for. */
const shown = new Map<string, () => void>();
/** The one that is asked for before it is. */
let wanted: string | null = null;

/** While a chat's talk is drawn. The answer ends it, and the find with it. */
export function whileTalkShows(id: string, start: () => void): () => void {
  shown.set(id, start);
  if (wanted === id) start();
  wanted = null;
  return () => {
    if (shown.get(id) !== start) return;
    shown.delete(id);
    endFind(id);
  };
}

/** The chat that is open on the side the person used last, once there is something to look in. */
export function chatInUse(): string | null {
  if (shown.size === 0 || settingsOpen()) return null;
  const tab = activeTab(stripOf(useTabs.getState(), useWorkspaces.getState().activeId));
  return tab.kind === "session" && shown.has(tab.sessionId) ? tab.sessionId : null;
}

export const askFind = (id: string | null) => void (id !== null && shown.get(id)?.());
/** From its tab, which comes to the front first. */
export function findIn(workspaceId: string, id: string) {
  wanted = shown.has(id) ? null : id;
  openSession(workspaceId, id);
  askFind(id);
}

/** Opens the bar, or gives it the keys again. `chosen`: words that are selected in the chat. */
export function startFind(id: string, chosen: string, from: () => number) {
  const held = findOf(id);
  const query = chosen || held?.query || "";
  if (!looks.has(id)) {
    const look: Look = { timer: undefined, again: undefined, run: 0, fresh: false, seq: seqOf(id), calm: false, told: new Map(), read: new Map(), gone: new Set(), stop: () => {} };
    const wait = () => void (look.again ??= setTimeout(() => goOn(id, look, wait), AGAIN_MS));
    look.stop = onChat(id, wait);
    looks.set(id, look);
    wait();
  }
  useFinds.setState({ [id]: { hits: null, at: null, goes: 0, way: -1, ...held, query, asked: (held?.asked ?? 0) + 1 } });
  if (query && query !== held?.query) lookFor(id, query, from);
}

export function endFind(id: string) {
  const look = looks.get(id);
  if (!look) return;
  look.stop();
  look.run += 1;
  clearTimeout(look.timer);
  clearTimeout(look.again);
  looks.delete(id);
  useFinds.setState(({ [id]: _, ...rest }) => rest, true);
}

/** Looks for it, and goes to the nearest message over `from`, which is what is being read. It is asked once the typing pauses. */
export function lookFor(id: string, query: string, from: () => number) {
  const look = looks.get(id);
  if (!look) return;
  clearTimeout(look.timer);
  look.run += 1;
  const words = phrasesOf(query).length > 0;
  look.fresh = words;
  change(id, { query, ...(!words && { hits: null, at: null }) });
  if (words) look.timer = setTimeout(() => void lookNow(id, look, from()), PAUSE_MS);
}

export function stepFind(id: string, by: 1 | -1) {
  const find = findOf(id);
  if (!find?.hits?.length) return;
  // One that came up as the chat went on was not gone to yet.
  const at = find.goes === 0 && find.at !== null ? find.at : beside(find.hits, find.at, by);
  change(id, { at, way: by, goes: find.goes + 1 });
}

/** It was gone to, and nothing of it is there: it does not count, and the next one is. */
export function notThere(id: string, pos: number) {
  const find = findOf(id);
  looks.get(id)?.gone.add(pos);
  if (!find?.hits) return;
  const hits = find.hits.filter((one) => one !== pos);
  const at = beside(hits, pos, find.way);
  change(id, { hits, at, ...(at !== null && { goes: find.goes + 1 }) });
}

/** All of them, or only the newest, over the ones held. Null when a newer look took its place. */
async function lookNow(id: string, look: Look, from: number | null) {
  const run = ++look.run;
  const live = () => looks.get(id) === look && look.run === run;
  const { query } = findOf(id)!;
  const phrases = phrasesOf(query);
  const has = holderOf(phrases);
  const fresh = from !== null;

  const inIndex = (async () => {
    const quieting = quietEnds(id);
    quieting.catch(() => {});
    const told = new Map<number, Hit>();
    let whole = false;
    for (let offset = 0; !whole && live() && (fresh || offset === 0); offset += PAGE) {
      const page = await search(id, query, offset);
      const quiet = await quieting;
      for (const hit of page) if (SAID.includes(hit.role) && !quiet.is(hit)) told.set(hit.pos, { pos: hit.pos, doubt: hit.role === "system" || mayHide(hit.snippet) || quiet.near(hit) });
      whole = page.length < PAGE;
    }
    return { told, whole };
  })();
  const here = () => {
    const told = new Map<number, Hit>();
    for (const { pos, block } of heldOf(id)) if (SAID.includes(block.role) && !block.hidden && has(block.text)) told.set(pos, { pos, doubt: true });
    return { told, whole: true };
  };

  // What is being written is in the index only once it ends.
  const writing = () => {
    const told = new Map<number, Hit>();
    for (const { pos, block } of heldOf(id)) if (SAID.includes(block.role) && block.streaming && !block.hidden && has(block.text)) told.set(pos, { pos, doubt: true });
    return told;
  };

  const land = ({ told, whole }: { told: Map<number, Hit>; whole: boolean }, go: boolean) => {
    // The index finds only the start of a run written without spaces, so what is here is looked in too.
    const loaded = runsTogether(query) ? here().told : writing();
    const kept = [...new Set([...withNewest(fresh ? [] : [...look.told.keys()], [...told.keys()], whole), ...loaded.keys()])].sort((a, b) => a - b);
    if (fresh) look.gone.clear();
    look.told = new Map(kept.map((pos) => [pos, told.get(pos) ?? loaded.get(pos) ?? look.told.get(pos)!]));
    return settle(id, look, has, live, go ? from : null);
  };

  // A machine that is off, or an older Crew: what is here is looked in, and the index has the last word if it comes.
  const late = Symbol();
  const first = await Promise.race([inIndex.catch(() => null), new Promise<typeof late>((done) => setTimeout(() => done(late), PATIENCE_MS))]);
  if (!live()) return;
  if (first !== late) return land(first ?? here(), fresh);
  await land(here(), fresh);
  const second = await inIndex.catch(() => null);
  if (second && live()) await land(second, false);
}

const search = (id: string, query: string, offset: number) => {
  const asked: SearchQuery = { query: lookedFor(query), sessionIds: [id], limit: PAGE, offset, sort: "newest" };
  return client.request<SearchHit[]>("messages_search", asked);
};

/** Where the turns of a bot that said nothing end: neither that nor what it noted on the way is drawn, unless the person had asked. */
async function quietEnds(id: string) {
  const kind = useSessions.getState().rows[id]?.kind;
  const says = ({ role, snippet }: SearchHit) => role === "assistant" && isNoReply(unmarked(snippet));
  const ends = kind === "bot" ? (await search(id, NO_REPLY, 0)).filter(says).map(({ pos }) => pos) : [];
  return {
    is: (hit: SearchHit) => kind !== "child" && says(hit),
    near: ({ role, pos }: SearchHit) => role === "assistant" && ends.some((end) => end > pos && end - pos <= QUIET_TURN),
  };
}

/** Says what was found. Those that may not be drawn are read first, the nearest before, for as long as nobody would notice; what is learnt later takes them off. */
async function settle(id: string, look: Look, has: (text: string) => boolean, live: () => boolean, from: number | null) {
  const hits = () =>
    [...look.told.values()].flatMap(({ pos, doubt }) => {
      const drawn = doubt ? look.read.get(pos) : undefined;
      return drawn === null || (drawn !== undefined && !has(drawn)) || look.gone.has(pos) ? [] : [pos];
    });
  const say = () => {
    const find = findOf(id)!;
    look.fresh = false;
    const now = hits();
    if (from === null) return change(id, { hits: now, at: find.at ?? nearest(now, Infinity) });
    change(id, { hits: now, at: nearest(now, from), way: -1, goes: now.length ? find.goes + 1 : 0 });
    from = null;
  };

  // What reads Markdown comes with the chat, and not with the window.
  const reader = await import("../lib/drawnText").catch(() => null);
  const near = from ?? Infinity;
  const doubts = [...look.told.values()].filter(({ pos, doubt }) => doubt && !look.read.has(pos)).map(({ pos }) => pos);
  doubts.sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || b - a);
  let said = false;
  const timer = setTimeout(() => {
    said = true;
    if (live()) say();
  }, SURE_MS);
  for (let reads = 0; reader && doubts.length > 0 && reads < READS && live(); ) {
    const pos = doubts.shift()!;
    if (look.read.has(pos)) continue;
    reads += 1;
    const around = await readDrawn(id, pos).catch(() => null);
    if (!around) break;
    for (const [at, block] of around) if (!block?.streaming) look.read.set(at, block && textOf(block, reader.drawnText));
  }
  clearTimeout(timer);
  if (live() && (!said || look.read.size > 0)) say();
}

/** What is drawn of it. The person's own words are drawn as they wrote them, but for whom they name. */
const textOf = (block: Block, drawn: (text: string) => string): string => (block.role === "assistant" || block.fromBot ? drawn(block.text) : plainMentions(block.text));

/** The chat went on, or did a moment ago. */
function goOn(id: string, look: Look, wait: () => void) {
  look.again = undefined;
  const find = findOf(id);
  if (!find || phrasesOf(find.query).length === 0) return;
  const seq = seqOf(id);
  if (look.fresh || seq !== look.seq || !look.calm) wait();
  if (look.fresh || (seq === look.seq && look.calm)) return;
  look.calm = seq === look.seq;
  look.seq = seq;
  void lookNow(id, look, null);
}
