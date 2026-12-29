import { awaitsUser, mateOf, type Block } from "../lib/blocks";
import { couldBecomeNoReply, isNoReply } from "../lib/noReply";
import { isQuietNote } from "../lib/quietNotes";
import { isPerson } from "../lib/steps";
import { sameList } from "./arrange";
import { askedCalls } from "./askedCalls";

export type Speaker = "me" | "agent" | "none";

type Common = {
  id: string;
  /** Whose side it is on. */
  by: Speaker;
  /** The room over it: none for the first, a hair between bubbles of one speaker, a little between two lines, more when the speaker changes. */
  gap: "none" | "tight" | "close" | "near" | "far";
  /** The last of its speaker's before the other speaks: the tail of the bubble, and the face, are there. */
  last: boolean;
  /** The first of a day: said over it. */
  day: number | null;
};

export type SaidRow = Common & { kind: "said" };
/** What the agent did between two texts: one line that opens onto its steps. */
export type WorkRow = Common & {
  kind: "work";
  steps: string[];
  /** It is what the agent is on now. */
  live: boolean;
  /** How long it took, once it ended. */
  ms: number | null;
  /** What it began with is not here yet: how many steps it has, and how long it took, nobody knows. */
  cut: boolean;
};
/** Something that waits for the person, or did: a permission, a question, a change to confirm. */
export type AskRow = Common & {
  kind: "ask";
  /** The call that a permission was given to, when it is a block of its own. */
  call?: string;
};
/** One line of what happened: a letter, an agent that was started, a note. */
export type LineRow = Common & { kind: "line" };
/** Several agents that were started one after the other: one line that opens onto theirs. */
export type StartedRow = Common & { kind: "started"; lines: string[] };

/** A line of the chat. Its id is its block's, or its first step's, and what it says is in the blocks: a row only tells which there are. */
export type Row = SaidRow | WorkRow | AskRow | LineRow | StartedRow;

export type RowsOf = {
  /** A bot talks: its notes to itself are part of its work, and what it does unasked and unsaid is not shown. */
  bot: boolean;
  /** An ended turn of just `NO_REPLY` is an answer to nobody. Not so for a subagent, whose last words are its result. */
  marker: boolean;
  working: boolean;
  /** There are older blocks than these, so what comes first may be the end of something. */
  more: boolean;
  /** What a line that was cut was called by. It is still that one once it is longer. */
  called?: string | null;
};

/** Claude Code's tool for putting files in front of the person. */
const SHARE_TOOL = "SendUserFile";
export const isShared = (block: Block) => block.tool?.name === SHARE_TOOL && (block.files?.length ?? 0) > 0;

/** What waits, or waited, for the person. A permission that was given goes on as the call it was for, which keeps it: that of a subagent is in its own chat. */
const isAsk = (block: Block) => block.role === "question" || block.confirm !== undefined || block.approval !== undefined;
const isGiven = (block: Block) => !mateOf(block) && block.approval?.decided !== undefined && block.approval.decided !== "deny";

/** A call that has a line of its own: a letter that went, an agent that was started, something done to another session. */
function isBeat(block: Block): boolean {
  const detail = block.tool?.detail;
  if (detail?.kind === "agent" || detail?.kind === "message") return true;
  return detail?.kind === "crew" && detail.verb !== "read_session" && detail.verb !== "list_peers";
}

/** A message to the person: what it said is a block of its own, after it. Not so one that did not go. */
function isToMe({ tool }: Block): boolean {
  const detail = tool?.detail;
  return detail?.kind === "message" && isPerson(detail.to) && !detail.error && tool!.status !== "failed";
}

/** An agent that was started, by a letter or by the provider's own call. */
function isStart(block: Block | undefined): boolean {
  const detail = block?.tool?.detail;
  return detail?.kind === "agent" || (detail?.kind === "message" && detail.what !== undefined && detail.what !== "handoff" && !detail.error);
}

/** A question still open is among the last blocks: nothing much goes on past it. */
export const WAITS_WITHIN = 20;
const NOTE_MAX = 400;
/** Whether something a bot wrote on the way was written to be read, and is not a note between two calls: a list, a table, code, or long. */
export function isOutput(text: string): boolean {
  return text.trim().length > NOTE_MAX || /^(?:#{1,6} |```|~~~|\||> |[-*+] |\d+[.)] )/m.test(text.trim());
}

/** The call a question came by: the question says it all. */
const isQuestionCall = (block: Block) => /^(?:question|ask_?user_?question)$/i.test(block.tool?.name ?? "");

/** Something is drawn of it. */
const speaks = (block: Block) => block.role === "assistant" && !block.hidden && (block.text.trim() !== "" || Boolean(block.files?.length));

/**
 * Where the rows can start, in a page that is not the chat's first: at the first thing said, or a bot's first whole turn. What comes before is
 * the end of a line whose start is not here. -1 when the page has no such place, and an older one is needed.
 */
export function cleanEdge(blocks: readonly Block[], { bot, more }: Pick<RowsOf, "bot" | "more">): number {
  if (!more) return 0;
  return blocks.findIndex((block) => block.role === "user" || (!bot && speaks(block)));
}

/**
 * Where the last row starts that may go on past the page, in one that does not reach the end: at the last thing said, or a bot's last turn.
 * What comes before is whole. 0 when nothing here is.
 */
export function cleanFoot(blocks: readonly Block[], bot: boolean): number {
  return Math.max(0, blocks.findLastIndex((block) => block.role === "user" || (!bot && speaks(block))));
}

/** The row that has a block, by its place among them. `whole` is false when it is not drawn: then it is the one before it, or the first. */
export function rowOf(rows: readonly string[], row: ReadonlyMap<string, Row>, blocks: readonly Block[], at: number): { row: string; whole: boolean } | null {
  const id = blocks[at]?.id;
  const inside = (row: Row) => (row.kind === "work" ? row.steps : row.kind === "started" ? row.lines : row.kind === "ask" && row.call ? [row.id, row.call] : [row.id]);
  const has = rows.find((one) => id !== undefined && inside(row.get(one)!).includes(id));
  if (has !== undefined) return { row: has, whole: true };
  const before = new Set(blocks.slice(0, Math.max(0, at)).map((block) => block.id));
  const near = rows.findLast((one) => before.has(one)) ?? rows[0];
  return near === undefined ? null : { row: near, whole: false };
}

/** What a turn of a bot's shows: which of its texts were said, and whether its work is worth a line. */
function readTurn(turn: readonly Block[], live: boolean) {
  const last = turn.findLast((block) => block.role === "assistant" && !block.sent);
  const quiet = last !== undefined && isNoReply(last.text) && !(live && last.streaming);
  // Work that came after a text, in a turn still running, makes it a note.
  const after = last ? turn.slice(turn.indexOf(last) + 1) : [];
  const answer = quiet || (live && after.some((block) => block.role === "tool" || block.role === "reasoning")) ? undefined : last;
  const asked = turn[0]?.role === "user" && !turn[0].hidden && !turn[0].fromBot;
  return { said: (block: Block) => block.sent || block === answer || (!quiet && isOutput(block.text)), work: asked || !quiet };
}

export function rowsOf(all: readonly Block[], options: RowsOf): Row[] {
  const { bot, marker, working } = options;
  const edge = cleanEdge(all, options);
  const blocks = edge > 0 ? all.slice(edge) : all;
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const calls = askedCalls(blocks, (call) => isBeat(call) || isShared(call));
  /** The permission of each of those calls. The call says nothing by itself: until it is given it did not run. */
  const asked = new Map([...calls].map(([ask, call]) => [call.id, byId.get(ask)!]));
  const rows: Row[] = [];
  let steps: Block[] = [];
  let beats: Row[] = [];
  let turn: ReturnType<typeof readTurn> | null = null;
  let dayOf: number | undefined;

  const common = (block: Block, by: Speaker): Common => ({ id: block.id, by, gap: "none", last: false, day: null });
  const askRow = (block: Block): AskRow => {
    const call = isGiven(block) && calls.get(block.id);
    return { ...common(block, "agent"), kind: "ask", ...(call && { call: call.id }) };
  };
  const work = (did: Block[], next?: Block) => {
    const first = did[0];
    if (!first || !(turn?.work ?? true)) return;
    const end = next?.at ?? did.at(-1)!.at;
    const ms = first.at !== undefined && end !== undefined && end > first.at ? end - first.at : null;
    const steps = did.map((step) => step.id);
    const id = options.called && steps.includes(options.called) ? options.called : first.id;
    rows.push({ ...common(first, "agent"), id, kind: "work", steps, live: false, ms, cut: edge < 0 && rows.length === 0 });
  };
  const flush = (next?: Block) => {
    // Of the permissions given between two texts, the last one says it for all. The rest are part of the work.
    const given = steps.findLastIndex((step) => isGiven(asked.get(step.id) ?? step));
    if (given >= 0) {
      const step = steps[given]!;
      work(steps.slice(0, given), step);
      rows.push(askRow(asked.get(step.id) ?? step));
    }
    work(steps.slice(given + 1), next);
    rows.push(...beats);
    steps = [];
    beats = [];
  };
  const put = (row: Row, block: Block) => {
    flush(block);
    if (block.at !== undefined) {
      if (newDay(block.at, dayOf, options.more)) row.day = block.at;
      dayOf = block.at;
    }
    rows.push(row);
  };

  // From here on it still goes: what the person answers stays where it was asked.
  const going = working ? blocks.findLastIndex((block) => block.role === "user") : Infinity;
  let turnEnd = 0;
  blocks.forEach((block, at) => {
    if (bot && at === turnEnd) {
      flush(block);
      turnEnd = at + 1;
      while (turnEnd < blocks.length && blocks[turnEnd]!.role !== "user") turnEnd += 1;
      turn = readTurn(blocks.slice(at, turnEnd), working && turnEnd === blocks.length);
    }
    if (block.hidden || isQuietNote(block) || (isQuestionCall(block) && blocks[at + 1]?.role === "question")) return;
    if (asked.has(block.id) || isToMe(block)) return;
    if (isGiven(block) && at < going) return void steps.push(calls.get(block.id) ?? block);
    if (isAsk(block)) return put(askRow(block), block);
    switch (block.role) {
      case "user":
        return put(block.fromBot ? { ...common(block, "none"), kind: "line" } : { ...common(block, "me"), kind: "said" }, block);
      case "assistant": {
        if (!speaks(block)) return;
        // It may turn out to be the marker, and then nothing was said.
        if (marker && (isNoReply(block.text) || (block.streaming && couldBecomeNoReply(block.text)))) return;
        if (turn && !turn.said(block)) return void steps.push(block);
        return put({ ...common(block, "agent"), kind: "said" }, block);
      }
      case "system":
        // In a bot's chat only what failed is said aloud; the rest is part of what it did.
        if (bot && block.kind === "note") return void steps.push(block);
        return put({ ...common(block, "none"), kind: "line" }, block);
      default:
        if (isShared(block)) return put({ ...common(block, "agent"), kind: "said" }, block);
        if (isBeat(block)) return void beats.push({ ...common(block, "none"), kind: "line" });
        steps.push(block);
    }
  });
  flush();

  // Stopped at something it asked, it is on nothing.
  if (working && !blocks.slice(-WAITS_WITHIN).some(awaitsUser)) {
    // What came before something it asked is over.
    const over = rows.findLastIndex((row) => row.kind === "said" || row.kind === "ask");
    const work = rows.findLast((row, at) => row.kind === "work" && at > over) as WorkRow | undefined;
    if (work) work.live = true;
  }
  for (let at = 0; at < rows.length; at += 1) {
    let to = at;
    while (rows[to]?.kind === "line" && rows[to]!.day === null && isStart(byId.get(rows[to]!.id))) to += 1;
    if (to - at < 2) continue;
    rows.splice(at, to - at, { ...rows[at]!, kind: "started", lines: rows.slice(at, to).map((row) => row.id) } as StartedRow);
  }
  let after: Speaker | null = null;
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const row = rows[at]!;
    row.gap = gapOf(rows[at - 1], row, bot);
    row.last = row.by !== after;
    if (row.by !== "none") after = row.by;
  }
  return rows;
}

/**
 * The rows once older blocks came before the ones `held` was made from: only the new ones are gone through, up to the row where the held ones
 * start. A page is read each few screens of a long chat, and going through all of it each time takes longer the further up one reads. Null when
 * the two do not meet at such a row, and they have to be made whole.
 */
export function withOlder(held: readonly Row[], blocks: readonly Block[], added: number, options: RowsOf): Row[] | null {
  const from = cleanEdge(blocks.slice(added), { bot: options.bot, more: true });
  const first = held[0];
  if (from < 0 || !first || first.by === "none" || blocks[added + from]!.at === undefined || !held.some((row) => row.kind === "said")) return null;
  const older = rowsOf(blocks.slice(0, added + from + 1), { ...options, working: false });
  const meets = older.pop();
  if (meets?.id !== first.id || meets.kind !== first.kind) return null;
  return [...older, { ...first, gap: meets.gap, day: meets.day }, ...held.slice(1)];
}

function gapOf(before: Row | undefined, row: Row, bot: boolean): Row["gap"] {
  if (!before) return "none";
  const said = before.kind === "said" && row.kind === "said";
  if (said && before.by === row.by && (bot || row.by === "me")) return "tight";
  if (before.by === "me" || row.by === "me") return "far";
  return before.kind !== "said" && row.kind !== "said" ? "close" : "near";
}

/** Whether what a message offers to choose can still be: the person has said nothing after it, and nothing newer is offered. Whatever else comes leaves it. */
export const isOffered = (rows: readonly string[], row: ReadonlyMap<string, Row>, blocks: ReadonlyMap<string, Block>, id: string): boolean =>
  rows.findLast((one) => row.get(one)!.by === "me" || Boolean(blocks.get(one)?.choices?.length)) === id;

const dayAt = (at: number) => new Date(at).toDateString();

/** Whether a day starts there. Of the oldest that is here, only the chat's very first can tell, and today goes without saying. */
function newDay(at: number, before: number | undefined, more: boolean): boolean {
  if (before === undefined) return !more && dayAt(at) !== dayAt(Date.now());
  return dayAt(at) !== dayAt(before);
}

/** `next`, or the row held for it when both say the same, so that what draws it does not draw again. */
export function sameRow(held: Row | undefined, next: Row): Row {
  if (!held || held === next || held.kind !== next.kind) return next;
  const whole = held as Record<string, unknown>;
  const steps = held.kind === "work" && next.kind === "work" ? { steps: sameList(held.steps, next.steps) } : {};
  const lines = held.kind === "started" && next.kind === "started" ? { lines: sameList(held.lines, next.lines) } : {};
  const row = { ...next, ...steps, ...lines };
  return Object.entries(row).every(([key, value]) => whole[key] === value) ? held : row;
}

/** Whether two versions of a block make the same rows: only its words, or what its call printed, went on. */
export function sameShape(a: Block, b: Block): boolean {
  if (a === b) return true;
  const opening = (block: Block) => block.text.length < 24 && couldBecomeNoReply(block.text);
  return (
    a.id === b.id &&
    a.role === b.role &&
    a.hidden === b.hidden &&
    a.streaming === b.streaming &&
    a.kind === b.kind &&
    a.files === b.files &&
    a.at === b.at &&
    a.tool?.detail?.kind === b.tool?.detail?.kind &&
    isToMe(a) === isToMe(b) &&
    isStart(a) === isStart(b) &&
    a.approval?.decided === b.approval?.decided &&
    a.confirm?.state === b.confirm?.state &&
    awaitsUser(a) === awaitsUser(b) &&
    (a.text === b.text || (speaks(a) === speaks(b) && opening(a) === opening(b)))
  );
}
