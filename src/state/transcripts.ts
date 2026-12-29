import { createStore, useStore, type StoreApi } from "zustand";
import { applyEvent, awaitsUser, mateOf, timeCall, type Block } from "../lib/blocks";
import { client } from "../lib/client";
import { envOfSession, onConnected } from "../lib/client/registry";
import type { MessagePage, SessionStatusEvent, TranscriptApply } from "../lib/protocol";
import { reloader, RETRY_MS, type Reloader } from "../lib/reloader";
import { sameList } from "./arrange";
import { onSessionsGone, useSessions } from "./sessions";
import { onTabClosed, sessionTab } from "./tabs";
import { blockAt, endOf, joined, linked, type Pages } from "./transcriptPages";
import { cleanEdge, cleanFoot, rowOf, rowsOf, sameRow, sameShape, WAITS_WITHIN, withOlder, type Row } from "./transcriptRows";

/** What a chat opens with: more than a screen, and little to wait for. The rest comes behind it, as the reader goes up. */
const FIRST = 40;
/** And each time after that. */
const PAGE = 100;
/** Where it starts in the middle of a long run of calls it goes further back at once, to where a line starts. crewd gives 500 at most. */
const LEAP = 400;
const LEAPS = 10;
/** What a page weighs at most, where any number of blocks will do. */
const PAGE_BYTES = 256 * 1024;
/** How many closed chats are kept, to go back to as they were, and how many blocks they may hold between them. */
const KEPT = 8;
const KEPT_BLOCKS = 8_000;
/** How long the message a chat was opened at stays marked. */
const FOUND_MS = 2_400;
/** How many times a message that was asked for is, before the chat opens at its end. */
const TRIES = 3;

/** A chat as it is drawn. `rows` is the list, by id; each row reads its own `row` and `blocks`, so what grows draws alone. */
export type Chat = {
  /** `failed`: nothing could be read, and it keeps trying. What was read once stays, whatever happens to its machine. */
  status: "loading" | "ready" | "failed";
  rows: readonly string[];
  row: ReadonlyMap<string, Row>;
  blocks: ReadonlyMap<string, Block>;
  /** How long each thought took, by block. A call says its own. */
  took: ReadonlyMap<string, number>;
  /** A turn is running, or waiting for the person. */
  working: boolean;
  /** It works, and no row says so yet. */
  silent: boolean;
  /** There are older messages than these. */
  more: boolean;
  /** There are newer ones than these: what is drawn is a stretch from far up, and does not reach the end yet. */
  later: boolean;
  /** The message it was just opened at, and the row that has it. */
  found: Found | null;
  /** Another one each time it goes somewhere else in the chat at once, and is drawn anew from there. */
  visit: number;
  /** Another one each time it is asked to go to its end, which it reaches without being drawn anew. */
  ending: number;
};

export type Found = { row: string; block: string };

const EMPTY: Omit<Chat, "row" | "blocks" | "took"> = { status: "loading", rows: [], working: false, silent: false, more: false, later: false, found: null, visit: 0, ending: 0 };

/** Where a chat was being read: a row, and how far under the top edge it was. With no offset, it was asked for. Null at the end, which it follows. */
export type Place = { row: string; offset: number | null } | null;

/** The same by its position, which it has for good. `asked`: for the message that is there, which is marked. */
type Spot = { pos: number; offset: number | null; asked: boolean };

type Entry = {
  id: string;
  store: StoreApi<Chat>;
  row: Map<string, Row>;
  drawn: Map<string, Block>;
  took: Map<string, number>;
  /** The transcript from some block to its end, where what happens lands. */
  tail: Pages;
  /** A stretch from before it, while that is what is read. It goes on at both ends, and is one with the tail once they touch. */
  apart: Pages | null;
  /** Where it was asked to open, until it does. */
  wanted: Spot | null;
  /** Confirmations that wait, from before the pages in hand. */
  cards: Block[];
  /** The last event in hand: the next one is one more, or something was missed. */
  seq: number;
  working: boolean;
  /** What the rows on screen were made from. */
  shown: { blocks: Block[]; key: string; more: boolean };
  /** What came while a page was on its way. Null when none is. */
  early: TranscriptApply[] | null;
  /** Whether it works, as heard since that page was asked for: the page may be from before. */
  heard: boolean | null;
  older: Promise<void> | null;
  /** Who asked for older rows, while they are being brought. */
  going: Reloader | null;
  /** And who asked for newer ones. */
  coming: Reloader | null;
  /** None while nobody has it open. */
  reader: Reloader | null;
  /** Something was missed while it was closed. */
  stale: boolean;
  env: string;
  opened: number;
  place: Place;
  /** The lines the person opened. */
  unfolded: Set<string>;
  /** The line it starts with, while the beginning of that one is not here. */
  cut: string | null;
  frame: number | null;
};

const entries = new Map<string, Entry>();
/** Where the chats that were let go of were being read, to be read there again. Those with nothing here open at their end. */
const spots = new Map<string, Spot>();

function entryOf(id: string): Entry {
  let entry = entries.get(id);
  if (!entry) {
    const maps = { row: new Map<string, Row>(), blocks: new Map<string, Block>(), took: new Map<string, number>() };
    entry = {
      id, store: createStore<Chat>()(() => ({ ...EMPTY, ...maps })), row: maps.row, drawn: maps.blocks, took: maps.took,
      tail: { blocks: [], fromPos: 1, more: false }, apart: null, wanted: null, cards: [], seq: 0, working: false, shown: { blocks: [], key: "", more: false },
      early: null, heard: null, older: null, going: null, coming: null, reader: null, stale: true, env: "", opened: 0, place: null, unfolded: new Set(), cut: null, frame: null,
    }; // prettier-ignore
    entries.set(id, entry);
  }
  return entry;
}

/** Reads the smallest thing of a chat that is needed. The maps are the same ones always: select what is in them, not them. */
export const useChat = <T>(sessionId: string, select: (chat: Chat) => T): T => useStore(entryOf(sessionId).store, select);
export const useBlock = (sessionId: string, blockId: string): Block | undefined => useChat(sessionId, (chat) => chat.blocks.get(blockId));
export const chatOf = (sessionId: string): Chat => entryOf(sessionId).store.getState();

/** Whether the message a chat was just opened at is in a row: it is drawn open. */
export const wasFoundIn = (sessionId: string, row: string): boolean => chatOf(sessionId).found?.row === row;

/** The lines of a chat that the person opened. They are kept with it. */
export const isUnfolded = (sessionId: string, line: string): boolean => entryOf(sessionId).unfolded.has(line);
export function unfold(sessionId: string, line: string, open: boolean) {
  const { unfolded } = entryOf(sessionId);
  if (open) unfolded.add(line);
  else unfolded.delete(line);
}

/** Holds a chat open, its events and its pages with it. Answers what lets go of it: it is kept a while, to go back to as it was. */
export function openChat(sessionId: string): () => void {
  listen();
  const entry = entryOf(sessionId);
  // Again, so the ones opened last are the last to go.
  entries.delete(sessionId);
  entries.set(sessionId, entry);
  entry.opened += 1;
  if (entry.opened === 1) {
    entry.reader = readerOf(entry);
    if (entry.store.getState().status !== "ready") entry.wanted ??= spots.get(sessionId) ?? null;
    if (entry.stale || entry.env !== envOfSession(sessionId)) entry.reader.load();
    else if (entry.wanted) void seek(entry);
    else publish(entry);
  }
  return () => {
    entry.opened -= 1;
    if (entry.opened > 0) return;
    entry.reader?.stop();
    entry.reader = null;
    // The page on its way is not coming, nor the message it was going to.
    if (entry.early || entry.store.getState().status === "loading") entry.stale = true;
    entry.early = null;
    // Not at once: a chat that is drawn and not open yet looks like a closed one, and one that is drawn anew closes and opens.
    setTimeout(() => {
      if (entry.opened === 0) entry.wanted = null;
      letGo();
    });
  };
}

/** Opens a chat that is about to be shown, so that it shows with all it has. Settles once it is read, or can't be `soon`. */
export async function openAhead(sessionId: string, soon: number): Promise<() => void> {
  const close = openChat(sessionId);
  const { store } = entryOf(sessionId);
  let stop = () => {};
  await new Promise<void>((done) => {
    const look = () => store.getState().status !== "loading" && done();
    stop = store.subscribe(look);
    setTimeout(done, soon);
    look();
  });
  stop();
  return close;
}

/** Settles once the chats that are open are read, or can't be `soon`: for what can wait for them to be on screen. */
export async function chatsRead(soon: number): Promise<void> {
  const waited = [...entries.values()].filter(({ opened, store }) => opened > 0 && store.getState().status === "loading");
  for (const close of await Promise.all(waited.map(({ id }) => openAhead(id, soon)))) close();
}

/** Reads a chat that may be about to be opened. Answers what lets go of it: nothing of it is kept, unless it was opened meanwhile. */
export function readAhead(sessionId: string): () => void {
  const entry = entryOf(sessionId);
  // As it was left, it is here.
  if (entry.opened > 0 || entry.store.getState().status === "ready") return () => {};
  const close = openChat(sessionId);
  return () => {
    // Opened and closed again since, it is kept as any other.
    const opened = entry.opened > 1;
    close();
    if (!opened) setTimeout(() => entry.opened === 0 && drop(entry));
  };
}

/** Asks for the chat again, over what is held of it. */
export const reloadChat = (sessionId: string) => entries.get(sessionId)?.reader?.load();

/** Opens a chat at a message, by its position in the transcript, whether it is on screen or about to be. */
export function showMessage(sessionId: string, pos: number) {
  const entry = entryOf(sessionId);
  entry.wanted = { pos, offset: null, asked: true };
  // Not its end first, and then the message.
  if (entry.opened === 0) entry.store.setState({ status: "loading" });
  else if (!entry.early && entry.store.getState().status === "ready") void seek(entry);
}

/** Goes to the end, wherever it is read. */
export function showEnd(sessionId: string) {
  const entry = entries.get(sessionId);
  if (!entry) return;
  entry.wanted = null;
  if (!entry.apart) return entry.store.setState(({ ending }) => ({ ending: ending + 1 }));
  entry.apart = null;
  publish(entry);
  go(entry, null, null);
}

/** `found` stays a while, for the reader to see which it is. */
function go(entry: Entry, place: Place, found: Found | null) {
  entry.place = place;
  entry.store.setState(({ visit }) => ({ status: "ready", found, visit: visit + 1 }));
  if (found) setTimeout(() => entry.store.getState().found === found && entry.store.setState({ found: null }), FOUND_MS);
}

/** Hears each time a chat changes, as it is drawn: at most once a frame. */
export const onChat = (sessionId: string, hear: () => void): (() => void) => entryOf(sessionId).store.subscribe(hear);
/** It changes with whatever happens in a chat, and with nothing else. */
export const seqOf = (sessionId: string): number => entries.get(sessionId)?.seq ?? 0;

/** The positions of the blocks of a list, by id. The list is another one each time any changes. */
const places = new WeakMap<readonly Block[], Map<string, number>>();
/** The position of a block of the stretch that is read. */
export function posOf(sessionId: string, blockId: string): number | undefined {
  const { blocks, fromPos } = readOf(entryOf(sessionId));
  let place = places.get(blocks);
  if (!place) places.set(blocks, (place = new Map(blocks.map(({ id }, at) => [id, at]))));
  const at = place.get(blockId);
  return at === undefined ? undefined : fromPos + at;
}

/** The block at a position and the row it is drawn in, null for one that is not drawn. Undefined when it is not in the stretch that is read. */
export function drawnAt(sessionId: string, pos: number): { block: string; row: string } | null | undefined {
  const held = readOf(entryOf(sessionId));
  const block = blockAt(held, pos);
  if (!block) return undefined;
  const { rows, row } = chatOf(sessionId);
  const at = rowOf(rows, row, held.blocks, pos - held.fromPos);
  return at?.whole ? { block: block.id, row: at.row } : null;
}

/** The position of the last block of a chat. Null while something of it may be missing. */
export function lastPosOf(sessionId: string): number | null {
  const entry = entries.get(sessionId);
  return !entry || entry.stale || entry.early || entry.store.getState().status !== "ready" ? null : endOf(entry.tail);
}

/** The first row of the agent's that starts between two positions. Null when there is none, or what is read does not go back so far. */
export function agentRowIn(sessionId: string, from: number, to: number): string | null {
  const held = readOf(entryOf(sessionId));
  const { row } = chatOf(sessionId);
  for (let pos = from, block = blockAt(held, pos); block && pos <= to; block = blockAt(held, ++pos)) if (row.get(block.id)?.by === "agent") return block.id;
  return null;
}

/** All that is held of a chat, each block with its position. */
export function heldOf(sessionId: string): { pos: number; block: Block }[] {
  const { apart, tail } = entryOf(sessionId);
  return [apart, tail].flatMap((pages) => pages?.blocks.map((block, at) => ({ pos: pages.fromPos + at, block })) ?? []);
}

/** Reads what is around a position and tells what is drawn of it: a block by its position, or null for one that is not. */
export async function readDrawn(sessionId: string, pos: number): Promise<Map<number, Block | null>> {
  const { blocks, fromPos, more } = await around(entryOf(sessionId), pos);
  const bot = isBot(sessionId);
  const rows = rowsOf(blocks, { bot, marker: useSessions.getState().rows[sessionId]?.kind !== "child", working: false, more });
  const drawn = new Set(rows.flatMap((row) => (row.kind === "work" ? row.steps : row.kind === "started" ? row.lines : [row.id])));
  // What is before the first row, or may go on past the last, is not told.
  const whole = blocks.slice(0, Math.max(cleanFoot(blocks, bot), pos - fromPos + 1));
  const from = Math.max(0, cleanEdge(blocks, { bot, more }));
  return new Map(whole.flatMap((block, at) => (at < from ? [] : [[fromPos + at, drawn.has(block.id) ? block : null] as const])));
}

export const placeOf = (sessionId: string): Place => entryOf(sessionId).place;
export function keepPlace(sessionId: string, place: Place) {
  const entry = entries.get(sessionId);
  if (entry) entry.place = place;
}

/** Lets go of the closed chats that are too many, or too long, the ones opened longest ago first. */
function letGo() {
  const closed = [...entries.values()].filter((entry) => entry.opened === 0).reverse();
  let held = 0;
  closed.forEach((entry, at) => {
    held += entry.tail.blocks.length + (entry.apart?.blocks.length ?? 0);
    if (at < KEPT && held <= KEPT_BLOCKS && entry.store.getState().status === "ready") return;
    drop(entry);
  });
}

function drop(entry: Entry) {
  const { id, place } = entry;
  // One that never opened leaves what there was.
  if (entry.store.getState().status === "ready") {
    const pos = place ? posOf(id, place.row) : undefined;
    if (place && pos !== undefined) spots.set(id, { pos, offset: place.offset, asked: false });
    else spots.delete(id);
  }
  if (entry.frame !== null) cancelAnimationFrame(entry.frame);
  entries.delete(id);
}

/** It opens at its end the next time. */
function forgetPlace(id: string) {
  spots.delete(id);
  keepPlace(id, null);
}

/** Exactly so many blocks, or as many of them as weigh `maxBytes`. The steps of a subagent are not drawn, so they are not asked for. */
const pageOf = (sessionId: string, limit: number, beforePos?: number, maxBytes?: number) =>
  client.request<MessagePage>("transcript_tail", { sessionId, limit, steps: false, ...(beforePos !== undefined && { beforePos }), ...(maxBytes !== undefined && { maxBytes }) });

function readerOf(entry: Entry): Reloader {
  return reloader(
    () => {
      entry.early = [];
      entry.heard = null;
      entry.env = envOfSession(entry.id);
      // What was held stays only if this touches it.
      return pageOf(entry.id, entry.wanted || entry.tail.blocks.length ? PAGE : FIRST, undefined, PAGE_BYTES);
    },
    {
      loaded: (page) => void take(entry, page),
      failed: () => {
        // What came meanwhile was missed with it: the next page has it.
        entry.early = [];
        if (entry.store.getState().status === "loading") entry.store.setState({ status: entry.tail.blocks.length ? "ready" : "failed" });
      },
    },
  );
}

async function take(entry: Entry, page: MessagePage) {
  // An empty chat has no first position to say, and the next block is at 1.
  const next = { blocks: page.blocks, fromPos: page.fromPos || page.toPos + 1, more: page.more };
  Object.assign(entry, { tail: joined(entry.tail, next), seq: page.seq, working: entry.heard ?? page.working, cards: page.waiting ?? [], stale: false });
  link(entry);
  const early = entry.early ?? [];
  entry.early = null;
  // One the page already has is not news; one after a gap asks for the page again.
  for (const event of early) if (event.seq > entry.seq) hear(event);
  const { reader } = entry;
  // What a bot did unasked and unsaid draws nothing: it goes back to where something does.
  for (let leap = 0; leap < LEAPS && !entry.wanted; leap += 1) {
    publish(entry);
    const { fromPos, more } = readOf(entry);
    if (!more || chatOf(entry.id).rows.length > 0) break;
    await readOlder(entry, LEAP);
    if (entry.reader !== reader || readOf(entry).fromPos === fromPos) break;
  }
  if (entry.wanted) return seek(entry);
  entry.store.setState({ status: "ready" });
}

/** The stretch that is read. */
const readOf = (entry: Entry): Pages => entry.apart ?? entry.tail;
const startsCut = ({ id }: Entry, { blocks, more }: Pages) => more && cleanEdge(blocks, { bot: isBot(id), more }) < 0;

/** What is apart goes in front of the tail as soon as they touch. */
function link(entry: Entry) {
  const whole = entry.apart && linked(entry.apart, entry.tail);
  if (whole) Object.assign(entry, { tail: whole, apart: null });
}

/** Goes to the message that is wanted: with what is held, or with the pages around it. One asked for meanwhile is the one it goes to. */
async function seek(entry: Entry): Promise<void> {
  const { wanted, reader } = entry;
  if (!wanted) return;
  let piece: Pages | null = null;
  for (let tries = 0; tries < TRIES && !piece; tries += 1) {
    if (tries > 0) await new Promise((again) => setTimeout(again, RETRY_MS[tries - 1]));
    if (entry.wanted !== wanted || entry.reader !== reader) return;
    piece = await around(entry, wanted.pos).catch(() => null);
  }
  if (entry.wanted !== wanted || entry.reader !== reader) return;
  entry.wanted = null;
  if (!piece) {
    entry.store.setState({ status: "ready" });
    return publish(entry);
  }
  entry.apart = piece;
  link(entry);
  publish(entry);
  const held = readOf(entry);
  const { rows, row } = entry.store.getState();
  // One that is not drawn, as a bot's words to itself, is where it would be.
  const at = rowOf(rows, row, held.blocks, wanted.pos - held.fromPos);
  const block = blockAt(held, wanted.pos);
  go(entry, at && { row: at.row, offset: wanted.offset }, wanted.asked && at?.whole && block ? { row: at.row, block: block.id } : null);
}

/** The pages with a position and some on both sides, from what is held if it is there. They start and end where a row does. */
async function around(entry: Entry, pos: number): Promise<Pages> {
  const { id } = entry;
  const read = async (toPos: number, limit: number): Promise<Pages> => {
    const { blocks, fromPos, more } = await pageOf(id, limit, toPos + 1);
    return { blocks, fromPos: fromPos || 1, more };
  };
  let piece = [entry.apart, entry.tail].find((pages) => pages && blockAt(pages, pos)) ?? (await read(pos + PAGE, 2 * PAGE));
  const at = () => pos - piece.fromPos;
  const startsLate = () => startsCut(entry, piece) || cleanEdge(piece.blocks, { bot: isBot(id), more: piece.more }) > at();
  const endsSoon = () => endOf(piece) < entry.tail.fromPos - 1 && cleanFoot(piece.blocks, isBot(id)) <= at();
  for (let leap = 0; leap < LEAPS && startsLate(); leap += 1) piece = linked(await read(piece.fromPos - 1, LEAP), piece) ?? piece;
  for (let leap = 0; leap < LEAPS && endsSoon(); leap += 1) piece = linked(piece, await readNext(entry, piece, LEAP)) ?? piece;
  return piece;
}

/** What comes after a stretch, up to where the tail starts. */
async function readNext(entry: Entry, piece: Pages, limit: number): Promise<Pages> {
  const toPos = Math.min(endOf(piece) + limit, entry.tail.fromPos - 1);
  const { blocks, fromPos, more } = await pageOf(entry.id, toPos - endOf(piece), toPos + 1);
  return { blocks, fromPos, more };
}

/**
 * Brings what is before the pages in hand, until there is another row over them or nothing more: a long run of calls is all in one row,
 * and the reader, who goes up through rows, would never ask for the page before it. A second ask while it is on its way is the same one.
 */
export async function loadOlder(sessionId: string): Promise<void> {
  const entry = entries.get(sessionId);
  if (!entry || entry.going === entry.reader || entry.store.getState().status !== "ready") return;
  const { reader } = entry;
  const first = () => entry.store.getState().rows[0];
  entry.going = reader;
  let failures = 0;
  for (let limit = PAGE, over = false; readOf(entry).more && !over && entry.reader === reader; ) {
    const { fromPos } = readOf(entry);
    await readOlder(entry, limit);
    if (readOf(entry).fromPos === fromPos) {
      await new Promise((again) => setTimeout(again, RETRY_MS[failures++] ?? RETRY_MS.at(-1)));
      continue;
    }
    const was = first();
    // It is drawn in the next frame, as all that comes: between two of them, what is being read would lose its place.
    await new Promise(requestAnimationFrame);
    over = first() !== was;
    limit = LEAP;
  }
  if (entry.going === reader) entry.going = null;
}

function readOlder(entry: Entry, limit: number): Promise<void> {
  const { fromPos: before } = readOf(entry);
  const apart = entry.apart !== null;
  entry.older ??= pageOf(entry.id, limit, before, PAGE_BYTES)
    .then((page) => {
      const held = readOf(entry);
      if (held.fromPos !== before || (entry.apart !== null) !== apart) return;
      // What came meanwhile went on the end, so this is still what is before the first.
      const next = { blocks: [...page.blocks, ...held.blocks], fromPos: page.fromPos || 1, more: page.more };
      if (apart) entry.apart = next;
      else entry.tail = next;
      schedule(entry);
    })
    // Whoever wants it asks again.
    .catch(() => {})
    .finally(() => {
      entry.older = null;
    });
  return entry.older;
}

/** Brings what is after a stretch that does not reach the end, until there is another row under it or it does. */
export async function loadNewer(sessionId: string): Promise<void> {
  const entry = entries.get(sessionId);
  if (!entry?.apart || entry.coming === entry.reader) return;
  const { reader } = entry;
  const last = () => entry.store.getState().rows.at(-1);
  const was = last();
  entry.coming = reader;
  let failures = 0;
  for (let limit = PAGE; entry.apart && last() === was && entry.reader === reader; ) {
    const held: Pages = entry.apart;
    const next = await readNext(entry, held, limit).catch(() => null);
    if (!next) {
      await new Promise((again) => setTimeout(again, RETRY_MS[failures++] ?? RETRY_MS.at(-1)));
      continue;
    }
    // Older ones may have come meanwhile, or it may be reading somewhere else.
    const longer: Pages | null = entry.apart && endOf(entry.apart) === endOf(held) ? linked(entry.apart, next) : null;
    if (!longer) break;
    entry.apart = longer;
    link(entry);
    schedule(entry);
    await new Promise(requestAnimationFrame);
    limit = LEAP;
  }
  if (entry.coming === reader) entry.coming = null;
}

const isBot = (id: string) => useSessions.getState().rows[id]?.kind === "bot";

function hear({ sessionId, seq, event }: TranscriptApply) {
  const entry = entries.get(sessionId);
  if (entry?.early) return void entry.early.push({ sessionId, seq, event });
  if (!entry || entry.stale) return;
  if (seq !== entry.seq + 1) {
    // Something was lost on the way: the page has it.
    entry.stale = true;
    return entry.reader?.load();
  }
  entry.seq = seq;
  entry.tail = { ...entry.tail, blocks: timeCall(applyEvent(entry.tail.blocks, event), event) };
  if (event.type === "confirm.resolved") {
    entry.cards = entry.cards.filter((card) => card.confirm?.id !== event.confirmId);
    if (entry.apart) entry.apart = { ...entry.apart, blocks: applyEvent(entry.apart.blocks, event) };
  }
  if (event.type === "approval.resolved") entry.cards = entry.cards.filter((card) => card.approval?.requestId !== event.requestId);
  schedule(entry);
}

/** A card heard as it came has another id than the page gives it. */
const isSameCard = (a: Block, b: Block) => (b.confirm ? a.confirm?.id === b.confirm.id : a.approval?.requestId === b.approval?.requestId && mateOf(a)?.id === mateOf(b)?.id);

/** At most one draw a frame: a turn sends a line a word. */
function schedule(entry: Entry) {
  if (entry.opened === 0) return;
  entry.frame ??= requestAnimationFrame(() => {
    entry.frame = null;
    publish(entry);
  });
}

function publish(entry: Entry) {
  const { id, shown, drawn, row, took } = entry;
  const { blocks: held, more } = readOf(entry);
  const later = entry.apart !== null;
  const kind = useSessions.getState().rows[id]?.kind;
  // What goes on is at the end, which is not here. A row that may go on past what is here is not whole yet.
  const working = entry.working && !later;
  const outside = later ? [] : entry.cards.filter((card) => !held.some((block) => isSameCard(block, card)));
  const foot = later ? cleanFoot(held, kind === "bot") : held.length;
  const blocks = foot < held.length ? held.slice(0, foot) : outside.length ? [...held, ...outside] : held;
  const key = `${kind} ${working} ${later}`;
  let rows = entry.store.getState().rows;

  const reshaped = key !== shown.key || more !== shown.more || blocks.length !== shown.blocks.length || blocks.some((block, at) => !sameShape(shown.blocks[at]!, block));
  if (reshaped) {
    drawn.clear();
    const options = { bot: kind === "bot", marker: kind !== "child", working, more, called: entry.cut };
    const added = blocks.length - shown.blocks.length;
    const longer = key === shown.key && shown.more && added > 0 && shown.blocks.every((block, at) => block === blocks[added + at]);
    const made = (longer && withOlder([...row.values()], blocks, added, options)) || rowsOf(blocks, options);
    const next = made.map((one) => sameRow(row.get(one.id), one));
    row.clear();
    for (const one of next) row.set(one.id, one);
    if (next[0]?.kind === "work" && next[0].cut) entry.cut = next[0].id;
    rows = sameList(rows as string[], [...row.keys()]);
    blocks.forEach((block, at) => {
      drawn.set(block.id, block);
      const after = blocks[at + 1]?.at;
      if (block.role === "reasoning" && block.at !== undefined && after !== undefined && after > block.at) took.set(block.id, after - block.at);
    });
  } else {
    blocks.forEach((block, at) => {
      if (block !== shown.blocks[at]) drawn.set(block.id, block);
    });
  }
  entry.shown = { blocks, key, more };
  entry.store.setState({ rows, working: entry.working, more, later, silent: working && isSilent(rows, row, drawn) });
}

/** Whether nothing on screen tells that it works: no line of what it is on, no words being written, nothing it waits for. */
function isSilent(rows: readonly string[], row: ReadonlyMap<string, Row>, blocks: ReadonlyMap<string, Block>): boolean {
  const last = rows.findLast((id) => row.get(id)!.kind !== "line");
  if (last === undefined) return true;
  const block = blocks.get(last)!;
  // What was answered says nothing of what goes on, unless something else still waits.
  if (row.get(last)!.kind === "ask") return !rows.slice(-WAITS_WITHIN).some((id) => {
      const ask = blocks.get(id)!;
      // It goes on while one of its subagents waits.
      return awaitsUser(ask) && !mateOf(ask);
    });
  return row.get(last)!.kind === "said" && (block.role === "user" || !block.streaming);
}

const SESSION = sessionTab("").key;

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  client.on("transcript-apply", (payload) => hear(payload as TranscriptApply));
  client.on("session-status", (payload) => {
    const { sessionId, status } = payload as SessionStatusEvent;
    const entry = entries.get(sessionId);
    if (!entry) return;
    const working = status === "working" || status === "needs-input" || status === "starting";
    entry.heard = working;
    if (working === entry.working) return;
    entry.working = working;
    schedule(entry);
  });
  // A machine that answers again: what it said meanwhile was missed.
  onConnected((env) => {
    for (const entry of entries.values()) {
      if (envOfSession(entry.id) !== env) continue;
      entry.stale = true;
      entry.reader?.load();
    }
  });
  onSessionsGone((ids) => {
    for (const entry of entries.values()) if (ids.has(entry.id) && entry.opened === 0) drop(entry);
    for (const id of ids) spots.delete(id);
  });
  // Its page says where it was as it goes, which is after this.
  onTabClosed((_, key) => void (key.startsWith(SESSION) && setTimeout(() => forgetPlace(key.slice(SESSION.length)))));
}
