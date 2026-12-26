import { finderOf, phrasesOf } from "../../../lib/chatFind";
import { endFind, findOf, lookFor, notThere, useFinds } from "../../../state/chatFind";
import type { Row } from "../../../state/transcriptRows";
import { chatOf, drawnAt, onChat, posOf, showMessage } from "../../../state/transcripts";
import { inSight, scrollOf } from "../scroll";
import { marks, rangesIn } from "./marks";

/** After the page changes, or scrolls, the marks wait this long: a turn that is being written changes it every frame. */
const PAINT_MS = 120;
/** This many screens over and under the one that is seen have their marks already. */
const AHEAD = 1;
/** How long a message that is far is waited for, and then how many frames for it to be drawn. */
const WAIT_MS = 15_000;
const FRAMES = 20;
/** Between the bar and words that would be under it. */
const CLEAR = 20;

export type Looking = { find: (query: string) => void; close: () => void; stop: () => void };

const nextFrame = () => new Promise(requestAnimationFrame);
const viewIn = (place: HTMLElement) => place.querySelector<HTMLElement>(".talk-view");
const rowsIn = (view: HTMLElement) => [...view.querySelectorAll<HTMLElement>("[data-row]")];
/** The messages of a row, when each is drawn as a line in it. */
const partsOf = (row: Row | undefined): readonly string[] | null => (row?.kind === "work" && row.steps.length > 1 ? row.steps : row?.kind === "started" ? row.lines : null);
/** A message in its row. Null while the row is folded over it. */
const messageIn = (line: HTMLElement, block: string, row: Row | undefined) => (partsOf(row) ? line.querySelector<HTMLElement>(`[data-block="${CSS.escape(block)}"]`) : line);

/** The position of the last thing that is on screen. */
export function readingAt(sessionId: string, place: HTMLElement): number {
  const view = viewIn(place);
  const end = view?.getBoundingClientRect().bottom ?? 0;
  const last = view && rowsIn(view).findLast((line) => line.getBoundingClientRect().top < end);
  const row = chatOf(sessionId).row.get(last?.dataset.row ?? "");
  return (row && posOf(sessionId, partsOf(row)?.at(-1) ?? row.id)) ?? Infinity;
}

/** Goes to what is found in a chat, and marks it, for as long as its bar is open. */
export function looking(sessionId: string, place: HTMLElement): Looking {
  const paint = marks();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let going = 0;
  let find = finderOf([]);
  let query = "";
  let goes = 0;
  /** Where the look started: more letters look again from there, and not from where the ones before led. */
  let from: number | null = null;
  let stepped = false;
  let stopped = false;

  /** The words of a message in the page. None when it is not drawn, or folded away. */
  const wordsAt = (view: HTMLElement, at: { row: string; block: string }): Range[] => {
    const line = view.querySelector<HTMLElement>(`[data-row="${CSS.escape(at.row)}"]`);
    const message = line && messageIn(line, at.block, chatOf(sessionId).row.get(at.row));
    return message ? rangesIn(message, find) : [];
  };

  const repaint = () => {
    const view = viewIn(place);
    const now = findOf(sessionId);
    if (!view || !now?.hits?.length) return paint.clear();
    const hits = new Set(now.hits);
    const { top, bottom, height } = view.getBoundingClientRect();
    const all: Range[] = [];
    const shown: Range[] = [];
    for (const line of rowsIn(view)) {
      const box = line.getBoundingClientRect();
      if (box.bottom < top - AHEAD * height || box.top > bottom + AHEAD * height) continue;
      const row = chatOf(sessionId).row.get(line.dataset.row!);
      for (const block of partsOf(row) ?? [line.dataset.row!]) {
        const pos = posOf(sessionId, block);
        if (pos === undefined || !hits.has(pos)) continue;
        const message = messageIn(line, block, row);
        if (message) (pos === now.at ? shown : all).push(...rangesIn(message, find), ...rangesIn(message, find, true));
      }
    }
    paint.put(all, shown);
  };

  // It is told once that the page changed, and then not again until the marks are put right.
  const watch = new MutationObserver(() => later());
  const later = () => {
    watch.disconnect();
    timer ??= setTimeout(() => {
      timer = null;
      repaint();
      watch.observe(place, { childList: true, subtree: true, characterData: true });
    }, PAINT_MS);
  };

  /** Shows it if it is in the page, open. */
  const show = (pos: number): boolean => {
    const view = viewIn(place);
    const at = drawnAt(sessionId, pos);
    const words = view && at ? wordsAt(view, at)[0] : undefined;
    if (!words) return false;
    const scroll = scrollOf(view!);
    scroll?.show(words);
    // The chat's first words are under the bar, and there is nothing over them to scroll to: they get the room.
    const bar = place.querySelector("[data-find-bar]")!.getBoundingClientRect();
    const box = words.getBoundingClientRect();
    if (box.top < bar.bottom && box.right > bar.left) {
      view!.style.paddingTop = `${parseFloat(getComputedStyle(view!).paddingTop) + bar.bottom + CLEAR - box.top}px`;
      scroll?.show(words);
    }
    repaint();
    return true;
  };
  const go = async (pos: number) => {
    const mine = ++going;
    if (show(pos)) return;
    // Held and not drawn, there is nowhere to go to.
    if (drawnAt(sessionId, pos) !== null) {
      const { visit } = chatOf(sessionId);
      showMessage(sessionId, pos);
      const there = await arrives(sessionId, visit);
      for (let frame = 0; there && frame < FRAMES; frame += 1) {
        if (mine !== going || show(pos)) return;
        await nextFrame();
      }
      // Its machine did not answer: it may well be there.
      if (!there) return;
    }
    if (mine === going) notThere(sessionId, pos);
  };

  const hear = () => {
    const now = findOf(sessionId);
    if (!now) return;
    if (now.query !== query) find = finderOf(phrasesOf(now.query));
    if (now.goes !== goes && now.goes > 0 && now.at !== null) {
      stepped = now.query === query;
      query = now.query;
      void go(now.at);
    }
    goes = now.goes;
    later();
  };
  const stops = [useFinds.subscribe((finds, before) => finds[sessionId] !== before[sessionId] && hear())];
  place.addEventListener("scroll", later, { capture: true, passive: true });
  hear();

  const reading = (): number => {
    const now = findOf(sessionId)!;
    const view = viewIn(place);
    const at = now.at === null ? null : drawnAt(sessionId, now.at);
    const words = view && at ? wordsAt(view, at)[0] : undefined;
    // The person may have gone somewhere else since.
    if (from === null || !words || !inSight(view!, words)) from = readingAt(sessionId, place);
    else if (stepped) from = now.at!;
    return from;
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    going += 1;
    watch.disconnect();
    if (timer) clearTimeout(timer);
    place.removeEventListener("scroll", later, { capture: true });
    for (const end of stops) end();
    paint.clear();
  };
  return {
    find: (query) => lookFor(sessionId, query, reading),
    close: () => {
      stop();
      const view = viewIn(place);
      view?.style.removeProperty("padding-top");
      if (view) scrollOf(view)?.show(null);
      endFind(sessionId);
    },
    stop,
  };
}

/** Settles once the chat is somewhere else than in that visit, or with false when that takes too long. */
function arrives(sessionId: string, visit: number): Promise<boolean> {
  return new Promise((done) => {
    const end = (there: boolean) => {
      stop();
      clearTimeout(timer);
      done(there);
    };
    const timer = setTimeout(() => end(false), WAIT_MS);
    const stop = onChat(sessionId, () => chatOf(sessionId).visit !== visit && end(true));
    if (chatOf(sessionId).visit !== visit) end(true);
  });
}
