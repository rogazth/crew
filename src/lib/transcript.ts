import { client } from "./client";
import { envOfSession } from "./client/registry";
import { applyEvent, type Block, type HarnessEvent } from "./blocks";
import type { MessagePage, TranscriptApply } from "./protocol";

/**
 * How many blocks a chat opens with. A year of conversation is not something a
 * window has to hold to be useful, and a screenful is what the reader sees
 * before the scroller asks for the page behind it.
 */
const PAGE = 80;

/** What a chat surface reads. One object per session; a new one each publish. */
export type ThreadSnapshot = {
  blocks: Block[];
  ready: boolean;
  working: boolean;
  /** Older blocks exist before the first one held here. */
  more: boolean;
  loadingEarlier: boolean;
  /** The last block a search hit sent the reader to. Kept, not consumed: the
   *  chat scrolls to it once and leaves it marked. */
  focusId: string | null;
  /** Cards still waiting on the user that the page held does not reach back to. */
  waitingCards: Block[];
};

type Thread = {
  blocks: Block[];
  ready: boolean;
  /** The machine the page in hand came from; null until one did. */
  env: string | null;
  working: boolean;
  seq: number;
  /** Position of `blocks[0]` in the daemon's transcript, 1-based. */
  fromPos: number;
  more: boolean;
  loadingEarlier: boolean;
  focusId: string | null;
  /** Every pending confirmation card the daemon knows, from the last read. */
  cards: Block[];
  snapshot: ThreadSnapshot;
  loading: Promise<void> | null;
  /** The page before the first one, while it is on its way. */
  earlier: Promise<void> | null;
  listeners: Set<() => void>;
  frame: number | null;
};

const EMPTY: ThreadSnapshot = {
  blocks: [],
  ready: false,
  working: false,
  more: false,
  loadingEarlier: false,
  focusId: null,
  waitingCards: [],
};

const threads = new Map<string, Thread>();
let hooked = false;

/** Perf suite only (scripts/perf, VITE_CREW_PERF): what the runtime holds, to watch it grow. */
export function threadStats() {
  let blocks = 0;
  let listeners = 0;
  for (const row of threads.values()) {
    blocks += row.blocks.length;
    listeners += row.listeners.size;
  }
  return { threads: threads.size, blocks, listeners };
}

function ensureBridge() {
  if (hooked) return;
  hooked = true;
  client.on("transcript-apply", (payload) => {
    const apply = payload as TranscriptApply;
    applyRemote(apply.sessionId, apply.seq, apply.event);
  });
  client.onReconnect((here = () => true) => {
    for (const [id, row] of threads) {
      if (row.ready && here(id)) void reload(id);
    }
  });
}

function thread(id: string): Thread {
  let row = threads.get(id);
  if (!row) {
    row = {
      blocks: [],
      ready: false,
      env: null,
      working: false,
      seq: 0,
      fromPos: 0,
      more: false,
      loadingEarlier: false,
      focusId: null,
      cards: [],
      snapshot: EMPTY,
      loading: null,
      earlier: null,
      listeners: new Set(),
      frame: null,
    };
    threads.set(id, row);
  }
  return row;
}

/**
 * The runtime keeps writing while the tab is closed, so a subscriber must not
 * be the thing that owns the list. Publishing is coalesced per frame: a turn
 * streams a line per token and the surface only needs one paint each.
 */
export function subscribe(id: string, listener: () => void): () => void {
  ensureBridge();
  const row = thread(id);
  row.listeners.add(listener);
  return () => {
    row.listeners.delete(listener);
  };
}

export function read(id: string): ThreadSnapshot {
  return threads.get(id)?.snapshot ?? EMPTY;
}

/**
 * The blocks as they stand now, ahead of the next paint. A window in the
 * background gets no frames, so its snapshot can be a whole turn behind.
 */
export function latestBlocks(id: string): Block[] {
  return threads.get(id)?.blocks ?? [];
}

export function isReady(id: string): boolean {
  return threads.get(id)?.ready ?? false;
}

export function load(id: string): Promise<void> {
  ensureBridge();
  const row = thread(id);
  if (row.loading) return row.loading;
  // A page from another machine than the one now known to hold the session is
  // not its transcript: it was read before the window knew where it lives, or
  // the read failed. Either way, ask again.
  if (row.ready && row.env === envOfSession(id)) return Promise.resolve();
  row.loading = reload(id);
  return row.loading;
}

export async function reload(id: string): Promise<void> {
  ensureBridge();
  const row = thread(id);
  const held = row.fromPos;
  const env = envOfSession(id);
  try {
    const page = await client.request<MessagePage>("transcript_tail", { sessionId: id, limit: PAGE });
    take(row, page);
    // A card older than the page is still something to answer.
    row.cards = page.waiting ?? [];
    row.env = env;
  } catch {
    /* keep whatever we already have */
  }
  row.ready = true;
  row.loading = null;
  publish(row);
  // Walk back to the history the reader had opened. Asking for it in one page
  // does not work: the daemon caps a window, and silently handing back less
  // than was asked for is what throws them out of what they were reading.
  for (let page = 0; page < FOCUS_PAGES && row.fromPos > held && held > 0 && row.more; page += 1) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- each page starts where the previous one ended
    await loadEarlier(id);
  }
}

function take(row: Thread, page: MessagePage): void {
  row.blocks = page.blocks;
  row.working = page.working;
  row.seq = page.seq;
  // An empty page has no first block to report a position for, and the thread
  // then grows from live events alone: the next block lands at 1, and leaving
  // this at 0 puts every later position one line out.
  row.fromPos = page.fromPos > 0 ? page.fromPos : page.toPos + 1;
  row.more = page.more;
}

/** How many pages back a search hit — or a resync — is worth chasing. */
const FOCUS_PAGES = 5;

/** Bumped by every focus, so a walk through history a newer one replaced stops. */
let focusing = 0;

/**
 * Take the reader to a block by its position, loading history until it is in
 * hand. A hit from a year ago is not worth walking a year of pages for, so this
 * gives up after a few and leaves them at the oldest page it reached — unless
 * the caller asked for that hit by name, as a chat's find does. True when the
 * block was reached and is now the focus.
 */
export async function focus(id: string, pos: number, pages = FOCUS_PAGES): Promise<boolean> {
  const mine = (focusing += 1);
  await load(id);
  const row = threads.get(id);
  if (!row) return false;
  for (let page = 0; page < pages && row.fromPos > pos && row.more; page += 1) {
    const held = row.fromPos;
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- each page starts where the previous one ended
    await loadEarlier(id);
    if (mine !== focusing) return false;
    // A page that failed leaves the thread where it was; asking again at once fails the same way.
    if (row.fromPos === held) break;
  }
  if (mine !== focusing) return false;
  row.focusId = row.blocks[pos - row.fromPos]?.id ?? null;
  publish(row);
  return row.focusId !== null;
}

/** The page before the one in hand, prepended. A second ask while it is on its way waits for the same page. */
export function loadEarlier(id: string): Promise<void> {
  const row = threads.get(id);
  if (!row || !row.ready || !row.more) return Promise.resolve();
  if (row.earlier) return row.earlier;
  row.earlier = fetchEarlier(row, id).finally(() => {
    row.earlier = null;
  });
  return row.earlier;
}

async function fetchEarlier(row: Thread, id: string): Promise<void> {
  row.loadingEarlier = true;
  publish(row);
  try {
    const page = await client.request<MessagePage>("transcript_tail", {
      sessionId: id,
      limit: PAGE,
      beforePos: row.fromPos,
    });
    // A turn that landed while this was in flight only appended, so the older
    // page still sits in front of what is here.
    row.blocks = [...page.blocks, ...row.blocks];
    row.fromPos = page.fromPos;
    row.more = page.more;
  } catch {
    /* the button stays; the reader can try again */
  }
  row.loadingEarlier = false;
  publish(row);
}

/** A card that was answered no longer waits, wherever it sits. */
function settleCards(row: Thread, event: HarnessEvent): void {
  if (event.type === "confirm.resolved" && row.cards.length > 0) row.cards = row.cards.filter((card) => card.confirm?.id !== event.confirmId);
}

export function apply(id: string, event: HarnessEvent): void {
  const row = thread(id);
  row.blocks = applyEvent(row.blocks, event);
  settleCards(row, event);
  schedule(row);
}

function applyRemote(id: string, seq: number, event: HarnessEvent): void {
  const row = threads.get(id);
  if (!row?.ready) return;
  if (seq !== row.seq + 1) {
    void reload(id);
    return;
  }
  row.seq = seq;
  row.blocks = applyEvent(row.blocks, event);
  settleCards(row, event);
  schedule(row);
}

export function append(id: string, block: Block): void {
  const row = thread(id);
  row.blocks = [...row.blocks, block];
  schedule(row);
}

export function setWorking(id: string, working: boolean): void {
  const row = thread(id);
  if (row.working === working) return;
  row.working = working;
  schedule(row);
}

export function forget(id: string): void {
  const row = threads.get(id);
  if (!row) return;
  if (row.frame !== null) window.cancelAnimationFrame(row.frame);
  threads.delete(id);
}

function schedule(row: Thread): void {
  if (row.frame !== null) return;
  row.frame = window.requestAnimationFrame(() => {
    row.frame = null;
    publish(row);
  });
}

/** The waiting cards the blocks in hand do not hold: the same list while nothing changed, so a memo on it holds. */
function outsideCards(row: Thread): Block[] {
  const out = row.cards.filter((card) => !row.blocks.some((block) => block.confirm?.id === card.confirm?.id));
  const held = row.snapshot.waitingCards;
  return out.length === held.length && out.every((card, at) => card.confirm?.id === held[at]?.confirm?.id) ? held : out;
}

function publish(row: Thread): void {
  row.snapshot = {
    waitingCards: outsideCards(row),
    blocks: row.blocks,
    ready: row.ready,
    working: row.working,
    more: row.more,
    loadingEarlier: row.loadingEarlier,
    focusId: row.focusId,
  };
  for (const listener of row.listeners) listener();
}
