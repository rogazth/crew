import { use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import {
  awaitsUser,
  type Answers,
  type ApprovalDecision,
  type Block,
} from "../../lib/blocks";
import { scrollShadow } from "../../lib/scrollShadow";
import { dmTurns, quietNarration, foldTurns, groupRows, waitsOnConfirm, speaker, splitQueued, threadRows, turnStart, underway, type Row } from "../../lib/transcriptRows";
import { WorkingLine } from "./Activity";
import { QueuedGroup } from "./Letters";
import { Rows } from "./Rows";
import { ChoiceContext, useBackgroundScope, useChatSession, useLetterScope } from "./context";
import { useCommands } from "../../hooks/useCommands";
import { dispatchOf } from "../../lib/slashCommands";
import { AccessCard } from "../browser/AccessCard";
import { useAccessRequestOf } from "../browser/useBrowserAccess";
import { ChatFiles } from "./useFileOnDisk";
import { detailOf } from "../../lib/toolDetail";

const NEAR_BOTTOM_PX = 16;
/** How long a clicked row holds its place: the panel's 200ms, and room for what renders late in it. */
const ANCHOR_MS = 600;
/** How close to the top the reader gets before the page behind it is fetched. */
const PREFETCH_PX = 600;
/** How many frames to wait for a folded phase to mount the row it holds. */
const FOCUS_FRAMES = 20;
/** The step, down from the scroller's top edge, at which the row there is looked for. */
const PROBE_PX = 8;
type Props = {
  blocks: Block[];
  working: boolean;
  /** False while the tab sits behind another one, where nothing has a size. */
  active: boolean;
  /** Older blocks exist before the first one held; the header offers them. */
  more: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  /** The last block a search hit sent the reader to: scrolled to once, and
   *  left marked so the phase holding it stays open. */
  focusId: string | null;
  /** Pending confirmation cards older than the page held: they belong at the foot all the same. */
  waitingCards?: Block[] | undefined;
  /** False while the chat's find is open: it places the word it found, not the row holding it. */
  placeFocus?: boolean;
  onApprove: (requestId: number, decision: ApprovalDecision) => void;
  onAnswer: (requestId: number, answers: Answers | null) => void;
  /** Counts the messages the user has sent: a new one follows the foot again, wherever the reader was. */
  sent?: number;
  /** What closes the transcript, after the queue. */
  foot?: ReactNode;
  /** When the running turn began, for blocks that carry no time (a subagent's thread). */
  since?: number | undefined;
};

/** The working prompt as the transcript draws it, the same copy while the block is the same. */
const SETTLED_PROMPTS = new WeakMap<Block, Block>();

function settledPrompt(prompt: Block): Block {
  let copy = SETTLED_PROMPTS.get(prompt);
  if (!copy) {
    copy = { ...prompt, streaming: false };
    SETTLED_PROMPTS.set(prompt, copy);
  }
  return copy;
}

/** A card the agent is stopped on: the time is the reader's, not the agent's. */
function waiting(blocks: Block[]): boolean {
  return blocks.some(awaitsUser);
}

/** Room left above a message the view stops at: clear of the scroller's top fade. */
const OFFER_HEAD_PX = 44;

/**
 * The last message, when it offers choices (`data-offer`) and the foot would take its start out of sight: it is the
 * question they answer, so the view can stop at its top instead.
 */
function tallOffer(el: HTMLElement): { row: Element; id: string; top: number } | null {
  const rows = el.querySelectorAll("[data-message]");
  const row = rows[rows.length - 1];
  const id = row?.querySelector("[data-offer]") ? row.getAttribute("data-block") : null;
  if (!row || !id) return null;
  const top = row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - OFFER_HEAD_PX;
  return top < el.scrollHeight - el.clientHeight - NEAR_BOTTOM_PX ? { row, id, top: Math.max(0, top) } : null;
}

/** Where the reader is: the first row on screen, and how far below the top edge it sits. */
type Reading = { row: Element; id: string; offset: number };

/** The row at the top of the scroller, probed down from its edge past the gaps between rows. */
function rowAtTop(el: HTMLElement): Reading | null {
  const box = el.getBoundingClientRect();
  const x = box.left + box.width / 2;
  for (let y = box.top + 1; y < box.bottom; y += PROBE_PX) {
    const row = document.elementFromPoint(x, y)?.closest("[data-block]");
    const id = row?.getAttribute("data-block");
    if (row && id && el.contains(row)) return { row, id, offset: row.getBoundingClientRect().top - box.top };
  }
  return null;
}

/** Stick-to-bottom scroller, with a 16px threshold. */
export function Transcript({
  blocks,
  working,
  active,
  more,
  loadingEarlier,
  onLoadEarlier,
  focusId,
  waitingCards: outside,
  placeFocus = true,
  onApprove,
  onAnswer,
  foot,
  since,
  sent = 0,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  /** The row the reader is on, which stays put whatever lands above or below it. */
  const reading = useRef<Reading | null>(null);
  /** Where the reader is, measured from the bottom: what holds them when the
   *  row they were on is gone. */
  const fromBottom = useRef(0);
  /** The offer the view already stopped at: once, so a reader who goes down to the choices stays there. */
  const stoppedAt = useRef<string | null>(null);
  /** A row the reader just opened or closed: it stays where it was on screen while the panel moves. */
  const anchor = useRef<{ el: Element; until: number } | null>(null);
  // The queue at the foot waits under the working line, outside any turn.
  const { calls } = useBackgroundScope();
  const { inThread } = useLetterScope();
  // A bot's chat is a DM: no tools, thinking, notices or footers, only what the bot and the user say and the cards they act on.
  const chat = useChatSession();
  const bot = chat?.bot === true && !inThread;
  // A session of the user's that ended a turn with `NO_REPLY` gave no answer: what it wrote on the way folds with the work.
  const hush = chat?.quiet === true && !inThread;
  const choices = use(ChoiceContext);
  // What the chat knows after a slash, so a bot's chat keeps the answer to `/cost` and not to a message that starts with a path.
  const commands = useCommands(bot ? chat!.id : null)?.entries;
  const opensCommand = useCallback((text: string) => commands !== undefined && dispatchOf(text, commands).command !== undefined, [commands]);
  // A bot's chat draws no calls, so the person's leave to use their browser, which one waits on, is drawn on its own.
  const access = useAccessRequestOf(bot && working ? chat!.id : undefined);
  // Joined, so a turn that touches no new file keeps the same list while it streams.
  const filesKey = useMemo(() => touchedFiles(blocks).join("\n"), [blocks]);
  const files = useMemo(() => (filesKey ? filesKey.split("\n") : []), [filesKey]);
  const { rows, queued } = useMemo(() => {
    const grouped = groupRows(blocks, calls.size > 0 ? new Set(calls.keys()) : undefined);
    // A card still waiting on the user does not scroll away with what the agent does after it: it stays at the foot until answered.
    const waitingCards = [...(outside && outside.length > 0 ? groupRows(outside).filter(waitsOnConfirm) : []), ...grouped.filter(waitsOnConfirm)];
    const split = splitQueued(waitingCards.length > 0 ? grouped.filter((row) => !waitsOnConfirm(row)) : grouped);
    // The message the agent is already working on is that turn's prompt. It
    // sits above the working line; only what is still waiting stays queued.
    const prompt = underway(blocks, working);
    const queued = prompt ? split.queued.filter((block) => block.id !== prompt.id) : split.queued;
    const rows = prompt
      ? [...split.rows, { kind: "message" as const, block: settledPrompt(prompt) }]
      : split.rows;
    const turns = inThread ? threadRows(rows, working) : bot ? dmTurns(rows, working, opensCommand, quietNarration(blocks)) : foldTurns(rows, working, hush ? quietNarration(blocks) : undefined);
    // A pick is said by its offer, drawn answered: no bubble of its own, sent or waiting. Its turn still starts there.
    const picked = bot && choices ? new Set([...choices.picks.values()].map((pick) => pick.answer.id)) : null;
    const said = (row: Row) => !(row.kind === "message" && picked!.has(row.block.id));
    const shown = picked?.size ? turns.filter(said) : turns;
    const waits = picked?.size ? queued.filter((block) => !picked.has(block.id)) : queued;
    return { rows: waitingCards.length > 0 ? [...shown, ...waitingCards] : shown, queued: waits };
  }, [blocks, outside, calls, inThread, bot, hush, working, opensCommand, choices]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    // Hidden, everything measures 0: that would read as pinned to the bottom.
    if (!el || el.clientHeight === 0) return;
    scrollShadow(el);
    pinned.current =
      el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
    fromBottom.current = el.scrollHeight - el.scrollTop;
    reading.current = pinned.current ? null : rowAtTop(el);
  }, []);

  // The suppression has to leave with the hold, or the scroller stays unanchored.
  const endHold = useCallback(() => {
    anchor.current = null;
    if (scroller.current) scroller.current.style.overflowAnchor = "";
  }, []);

  const place = useCallback(() => {
    const el = scroller.current;
    // A tab behind another one is display:none, where every measurement reads
    // 0; writing one there is what lands the reader at the top of a year of
    // history the moment the tab is shown.
    if (!el || el.clientHeight === 0) return;
    const held = anchor.current;
    if (held) {
      // Held through the transition: the row stays, and scrollTop is left alone
      // so a wheel or trackpad gesture still moves the transcript.
      if (performance.now() < held.until && held.el.isConnected) return;
      endHold();
      onScroll();
    }
    if (pinned.current) {
      const offer = tallOffer(el);
      if (offer && offer.id !== stoppedAt.current) {
        stoppedAt.current = offer.id;
        el.scrollTop = offer.top;
        pinned.current = false;
        reading.current = { row: offer.row, id: offer.id, offset: offer.row.getBoundingClientRect().top - el.getBoundingClientRect().top };
        fromBottom.current = el.scrollHeight - el.scrollTop;
      } else el.scrollTop = el.scrollHeight;
      scrollShadow(el);
      return;
    }
    // Reading something further up: messages arriving below, history loading
    // above, or a resync trimming it, must leave that row where it was. Behind
    // another tab nothing could hold it, so this is also what brings it back.
    const mark = reading.current;
    const row = mark && (mark.row.isConnected ? mark.row : el.querySelector(`[data-block="${CSS.escape(mark.id)}"]`));
    if (mark && row) {
      mark.row = row;
      const moved = row.getBoundingClientRect().top - el.getBoundingClientRect().top - mark.offset;
      // Not written when still: a write stops the wheel's momentum.
      if (Math.abs(moved) >= 1) el.scrollTop += moved;
      fromBottom.current = el.scrollHeight - el.scrollTop;
      scrollShadow(el);
      return;
    }
    el.scrollTop = el.scrollHeight - fromBottom.current;
    scrollShadow(el);
  }, [endHold, onScroll]);

  // A click on anything that folds (a phase, a tool row, a letter) pins that
  // row for the length of the animation. Keyboard activation clicks too.
  const onClickCapture = (event: React.MouseEvent) => {
    const el = scroller.current;
    const trigger = (event.target as Element).closest("[aria-expanded]");
    if (!el || !trigger || !el.contains(trigger)) return;
    anchor.current = { el: trigger, until: event.timeStamp + ANCHOR_MS };
    // The panel's height change makes the browser chase its scroll anchor every
    // frame. Leaving that on, and undoing it by assigning scrollTop, is what
    // drops wheel and trackpad input until the transition ends.
    el.style.overflowAnchor = "none";
    const follow = () => {
      if (!anchor.current) return;
      if (performance.now() < anchor.current.until) requestAnimationFrame(follow);
      else {
        endHold();
        onScroll();
      }
    };
    requestAnimationFrame(follow);
  };

  useEffect(() => {
    return () => endHold();
  }, [endHold]);

  useLayoutEffect(place, [place, blocks, working, active]);

  // Sending is the reader asking to see their message and its answer: follow the foot again.
  // Set before the message lands, so the render that brings it scrolls to it.
  const lastSent = useRef(sent);
  useLayoutEffect(() => {
    if (sent === lastSent.current) return;
    lastSent.current = sent;
    endHold();
    pinned.current = true;
    reading.current = null;
    place();
  }, [sent, endHold, place]);

  // Shiki answering, an image resolving, a webfont landing: each one grows the
  // transcript after the paint that placed the reader. The observer runs
  // before that paint, so re-placing here is a number changing, not a jump.
  useEffect(() => {
    const el = scroller.current;
    const body = content.current;
    if (!el || !body) return;
    const observer = new ResizeObserver(place);
    observer.observe(body);
    observer.observe(el);
    return () => observer.disconnect();
  }, [place]);

  // Nearing the top asks for the page behind it. A hidden tab has no boxes to
  // intersect, so a background chat never fetches; the button stays for the
  // fetch that failed.
  useEffect(() => {
    const el = scroller.current;
    const mark = sentinel.current;
    if (!el || !mark || !more) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadEarlier();
      },
      { root: el, rootMargin: `${PREFETCH_PX}px 0px 0px 0px` },
    );
    observer.observe(mark);
    return () => observer.disconnect();
  }, [more, onLoadEarlier]);

  // Scrolled to once. The mark is the focus itself, so it survives until the
  // next hit — the animation fades it, and keeping it is what holds open the
  // phase the row lives in.
  const scrolled = useRef<string | null>(null);

  useEffect(() => {
    if (!focusId || scrolled.current === focusId) return;
    if (!placeFocus) {
      // Placed by the find bar; what is left here is to stop following the foot.
      scrolled.current = focusId;
      pinned.current = false;
      return;
    }
    let frames = 0;
    let handle = 0;
    // The row may live in a folded phase that opens on this render and mounts
    // its panel on the next one, so this looks again for a few frames.
    const look = () => {
      const target = scroller.current?.querySelector(
        `[data-block="${focusId}"]`,
      );
      if (target) {
        scrolled.current = focusId;
        pinned.current = false;
        target.scrollIntoView({ block: "center" });
        return;
      }
      frames += 1;
      if (frames <= FOCUS_FRAMES) handle = window.requestAnimationFrame(look);
    };
    look();
    return () => window.cancelAnimationFrame(handle);
  }, [focusId, placeFocus]);

  return (
    <div
      ref={scroller}
      data-selectable="blocks"
      data-focus={focusId ?? ""}
      onScroll={onScroll}
      onClickCapture={onClickCapture}
      className="crew-scroll-shadow min-h-0 flex-1 overflow-y-auto"
    >
      <div ref={content} className="crew-prose mx-auto w-full max-w-chat px-6 pt-8 pb-10">
        <div ref={sentinel} aria-hidden className="h-px" />
        {more && (
          <div className="mb-4 flex justify-center">
            <button
              type="button"
              disabled={loadingEarlier}
              onClick={onLoadEarlier}
              className="rounded-chrome px-2.5 py-1 text-[11px] text-icon transition-colors hover:bg-hover hover:text-text disabled:text-placeholder"
            >
              {loadingEarlier ? "Loading…" : "Earlier messages"}
            </button>
          </div>
        )}
        <ChatFiles value={files}>
          <Rows rows={rows} working={working} focusId={focusId} onApprove={onApprove} onAnswer={onAnswer} since={since ?? turnStart(blocks)} />
        </ChatFiles>
        {/* The live run's own line already says the agent is at it. */}
        {access && <div className="mt-2.5"><AccessCard request={access} /></div>}
        {working && (bot || rows.at(-1)?.kind !== "activity") && !waiting(blocks) && !access && (
          <div className={rows.length > 0 ? workingGap(rows.at(-1)!, bot) : ""}>
            <WorkingLine since={since ?? turnStart(blocks)} />
          </div>
        )}
        {queued.length > 0 && (
          <div className={rows.length > 0 || working ? "mt-7" : ""}>
            <QueuedGroup blocks={queued} />
          </div>
        )}
        {foot && <div className="mt-7">{foot}</div>}
      </div>
    </div>
  );
}

/** Under what came last: a bot's chat sits close to anything but the user's own bubble; the others close to the agent's own steps. */
function workingGap(last: Row, bot: boolean): string {
  const from = speaker(last);
  return (bot ? from === "user" : from !== "agent") ? "mt-7" : "mt-2.5";
}

/** Every file the chat's calls read or edited, once each, newest last. */
function touchedFiles(blocks: readonly Block[]): string[] {
  const files = new Set<string>();
  for (const block of blocks) {
    const detail = detailOf(block);
    if (detail?.kind === "file" || detail?.kind === "edit") files.add(detail.path);
  }
  return [...files];
}
