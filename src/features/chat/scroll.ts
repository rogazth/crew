import type { Place } from "../../state/transcripts";

/** This close to the end is at the end. */
const AT_END = 24;
/** The end is this far, and there is a button to go back to it. */
const FAR = 240;
/** More is asked for this long before the reader gets to it. */
const NEAR = 1400;
/** On a phone a finger throws it farther, and what it gets to before it is drawn is blank. */
const NEAR_THROWN = 5000;
/** How far down the view the message a chat is opened at goes. */
const SHOWN_AT = 1 / 3;
/** What the person moves the view with. */
const MOVES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
/** Words that were looked for are in plain sight clear of the bar they were typed in, and of the end of the view. */
const CLEAR = { top: 56, bottom: 24 };
/** A scroll this long after the person's last move is not theirs. */
const THEIRS_MS = 500;
/** Something opened by hand moves what is under it for this long, and the view stays. */
const OPENING_MS = 300;
/** On a phone, the room over the rows that is there for the older ones: more than a finger goes through without a stop. */
const RUNWAY = 100_000;
/** With no scroll for this long, and no finger on it, it stands still. */
const STILL_MS = 200;

type Heard = {
  /** The reader is coming near an end of what is drawn. */
  near: (side: "top" | "end") => void;
  /** They went far from the end, or came back. */
  away: (away: boolean) => void;
  /** Whether there is more to draw over the rows. */
  more: () => boolean;
};

export type Scroll = {
  /** Goes to the end, and stops what a finger left going. */
  toEnd: () => void;
  /** Rows came or went: puts the view right at once. Later, the browser may have moved it, and where the reader was is lost. */
  settle: () => void;
  /** Looks again at how near the ends are: there may be more drawn, or more to draw. */
  look: () => void;
  /** Puts some words in plain sight, if they are not, and stays with them whatever comes, until the person moves. With none, it lets go. */
  show: (words: Range | null) => void;
  /** Where the reader is, to come back to. */
  place: () => Place;
  stop: () => void;
};

/** The row that stays: how far down the view it is, and how far down all that scrolls. */
type Held = { row: HTMLElement; offset: number; down: number };

const scrolls = new WeakMap<Element, Scroll>();
/** What scrolls a view, for those who look for something in it. */
export const scrollOf = (view: Element): Scroll | undefined => scrolls.get(view);

/** Whether words can be read where they are. */
export function inSight(view: Element, words: Range): boolean {
  const [at, box] = [words.getBoundingClientRect(), view.getBoundingClientRect()];
  return at.top >= box.top + CLEAR.top && at.bottom <= box.bottom - CLEAR.bottom;
}

/** Brings words into what scrolls by itself inside the view: a wide table, a long note. */
function showInside(view: Element, words: Range) {
  for (let box = words.startContainer.parentElement; box && box !== view; box = box.parentElement) {
    if (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight) continue;
    const [at, around] = [words.getBoundingClientRect(), box.getBoundingClientRect()];
    if (at.left < around.left || at.right > around.right) box.scrollLeft += at.left - around.left - box.clientWidth * SHOWN_AT;
    if (at.top < around.top || at.bottom > around.bottom) box.scrollTop += at.top - around.top - box.clientHeight * SHOWN_AT;
  }
}

/** The first row that starts under the top edge, or the one that fills the view: what is over it may change, and it stays. */
function rowAt(list: Element, edge: number, bottom: number): HTMLElement | null {
  const rows = list.children as HTMLCollectionOf<HTMLElement>;
  let from = 0;
  let to = rows.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (rows[middle]!.getBoundingClientRect().top < edge) from = middle + 1;
    else to = middle;
  }
  const under = rows[from];
  return under && under.getBoundingClientRect().top < bottom ? under : (rows[from - 1] ?? null);
}

/**
 * Scrolls a chat. At the end it follows what is written; anywhere else the line that is being read stays where it is while things come
 * or grow over it. The browser does most of that by itself, without stopping a scroll that is going on, and what it leaves is put right
 * here before it is painted. `view` scrolls, and its first child holds the rows (`[data-row]`), and says when they get to the chat's end
 * (`data-ends`).
 *
 * With `runway`, for a phone, no one writes where the scroll is while a finger, or what it left going, moves it: Safari loses that write or
 * adds it twice, and the chat jumps by all that came over it. The rows have a room over them instead, and what comes takes from it, or gives
 * it back, so they stay where they are. That room is made again once it stands still.
 */
export function followScroll(view: HTMLElement, from: Place, heard: Heard, runway: boolean): Scroll {
  const list = view.firstElementChild as HTMLElement;
  let atEnd = from === null;
  let top = 0;
  let tall = 0;
  let opened = -Infinity;
  let movedAt = -Infinity;
  let away = false;
  let held: Held | null = null;
  /** The message it was opened at. It stays where it was put, whatever comes, until the person moves. */
  let shown: Held | null = null;
  /** The row that is laid out wherever it is, as something in it was gone to. */
  let laid: HTMLElement | null = null;
  /** It is where the chat was opened, and not somewhere gone to since. */
  let asOpened = false;
  /** A finger was the last to move it. */
  let byFinger = false;
  /** Holds it where it was just put, until what was left going has stopped. */
  let holding = 0;
  /** The room over the rows. Under none, the first of them are over what can be scrolled to. */
  let room = 0;
  let finger = false;
  /** It was put where it opens. */
  let started = false;
  let still: ReturnType<typeof setTimeout> | undefined;

  /** In the view's own px: behind a phone's drawer the window is drawn a little smaller. */
  const offsetOf = (one: Element | Range) => {
    const box = view.getBoundingClientRect();
    const drawn = runway && view.offsetWidth > 0 ? box.width / view.offsetWidth : 1;
    return (one.getBoundingClientRect().top - box.top) / (drawn < 0.998 ? drawn : 1);
  };
  const placed = (row: HTMLElement, offset = offsetOf(row)) => ({ row, offset, down: offset + view.scrollTop });
  const setRoom = (to: number) => {
    room = to;
    list.style.marginTop = to === 0 ? "" : `${to}px`;
  };
  /** Makes the room over the rows again, where it stands still, with every line where it is. */
  const level = () => {
    const more = view.scrollHeight - room > view.clientHeight + 1 && heard.more();
    if (more ? room >= RUNWAY / 2 : room === 0) return;
    // Read first: with less room there is less to scroll, and the browser takes it from where it was.
    const to = view.scrollTop + (more ? RUNWAY : 0) - room;
    setRoom(more ? RUNWAY : 0);
    view.scrollTop = to;
    top = view.scrollTop;
    hold();
  };
  const stirred = () => {
    if (!runway) return;
    clearTimeout(still);
    still = setTimeout(() => {
      // A busy page hears of a scroll late.
      if (finger || holding || Math.abs(view.scrollTop - top) >= 1) return stirred();
      still = undefined;
      level();
    }, STILL_MS);
  };
  const hold = () => {
    if (shown?.row.isConnected) return void (held = shown);
    const { top, bottom } = view.getBoundingClientRect();
    const row = atEnd ? null : rowAt(list, top, bottom);
    held = row && placed(row);
  };
  const putRight = () => {
    if (!held?.row.isConnected) return hold();
    if (runway && !shown && !holding && started) {
      const came = offsetOf(held.row) + view.scrollTop - held.down;
      if (Math.abs(came) >= 1) setRoom(room - came);
      if (still !== undefined || finger) return;
      // With less under it than there was, as the phone is turned, the browser took it from where it was.
      const lost = offsetOf(held.row) - held.offset;
      if (Math.abs(lost) >= 1) view.scrollTop += lost;
      return level();
    }
    const moved = offsetOf(held.row) - held.offset;
    // Only when it did move: a write stops a scroll that is going on.
    if (Math.abs(moved) < 1) return;
    const to = view.scrollTop + moved;
    view.scrollTop = to;
    // Close to an end of the chat it does not get that far down, or up: it stays where it got.
    if (shown && Math.abs(view.scrollTop - to) >= 1) shown.offset = offsetOf(shown.row);
    held.down = held.offset + view.scrollTop;
  };
  const left = () => view.scrollHeight - view.scrollTop - view.clientHeight;
  // Under the last row that is drawn there may be others, to come as the reader gets there: that is no end to follow.
  const isAtEnd = () => list.hasAttribute("data-ends") && left() <= AT_END;
  const look = () => {
    if (view.clientHeight === 0) return;
    const rest = left();
    if (away !== rest > FAR) heard.away((away = !away));
    const soon = runway ? NEAR_THROWN : NEAR;
    if (view.scrollTop - room < soon) heard.near("top");
    if (rest < soon) heard.near("end");
  };
  const toEnd = () => {
    shown = null;
    atEnd = true;
    view.scrollTop = view.scrollHeight;
    top = view.scrollTop;
  };
  const settle = () => (atEnd ? toEnd() : putRight());

  const letGo = () => {
    cancelAnimationFrame(holding);
    holding = 0;
    view.style.removeProperty("overflow-y");
  };
  /**
   * What goes by itself after the finger goes on whatever is written meanwhile, in Safari above all, and takes the view with it. It stops where
   * nothing scrolls, once that was drawn. For what the person asked to go to: what only keeps the lines still leaves them their scroll.
   */
  const stopGoing = () => {
    // Whether it still goes is not known: a busy page hears of it late.
    if (!byFinger) return;
    letGo();
    view.style.setProperty("overflow-y", "hidden");
    const drawn = (frames: number) => {
      holding = requestAnimationFrame(() => {
        settle();
        if (frames > 0) return drawn(frames - 1);
        letGo();
        settle();
        look();
      });
    };
    drawn(1);
  };

  const scrolled = () => {
    stirred();
    if (holding) return settle();
    // The first row there is goes no lower than the top of the view, and stays there until there is another over it.
    if (room > 0 && view.scrollTop < room) {
      setRoom(Math.max(0, view.scrollTop));
      // With none to come, what the finger left going would go on through all the room for nothing.
      if (!finger && !heard.more()) stopGoing();
    }
    // Rows come out lower than they were taken to be, and the browser goes up with them: a reader at the end is still there.
    if (atEnd && view.scrollHeight - room < tall && performance.now() - movedAt > THEIRS_MS) toEnd();
    tall = view.scrollHeight - room;
    // What is written between two frames moves the end away from a reader who did not move: only going up leaves it.
    if (!shown && (view.scrollTop < top - 1 || left() <= AT_END)) atEnd = isAtEnd();
    // The browser holds the lines still anywhere but at the very top.
    if (!runway && view.scrollTop === 0 && view.scrollHeight > view.clientHeight + 1) view.scrollTop = 1;
    top = view.scrollTop;
    hold();
    look();
  };
  const moved = ({ type }: Event) => {
    byFinger = type === "touchmove" || (byFinger && type === "pointerdown");
    if (holding) letGo();
    shown = null;
    movedAt = performance.now();
  };
  const pressed = (event: Event) => {
    if ((event.target as Element).closest("[aria-expanded]")) opened = performance.now();
  };
  const touched = ({ target }: Event) => {
    finger = true;
    const over = ({ touches }: TouchEvent) => {
      if (touches.length > 0) return;
      for (const end of ["touchend", "touchcancel"] as const) (target as HTMLElement).removeEventListener(end, over);
      finger = false;
      stirred();
    };
    // On what was touched, which hears of it even once it is no longer drawn.
    for (const end of ["touchend", "touchcancel"] as const) (target as HTMLElement).addEventListener(end, over);
  };
  const grew = new ResizeObserver(() => {
    if (performance.now() - opened < OPENING_MS) {
      atEnd = isAtEnd();
      hold();
    } else settle();
    look();
  });

  if (from) {
    const row = list.querySelector<HTMLElement>(`[data-row="${CSS.escape(from.row)}"]`);
    if (row && from.offset === null) shown = { row: row.querySelector<HTMLElement>("[data-found]") ?? row, offset: view.clientHeight * SHOWN_AT, down: 0 };
    asOpened = shown !== null;
    held = shown ?? (row && { row, offset: from.offset!, down: 0 });
    if (row) putRight();
    else atEnd = true;
  }
  if (atEnd) toEnd();
  top = view.scrollTop;
  hold();
  started = true;
  if (runway) {
    // The browser's own way of keeping the lines still is the write that is not wanted.
    view.style.setProperty("overflow-anchor", "none");
    view.addEventListener("touchstart", touched, { passive: true });
    level();
  }

  view.addEventListener("scroll", scrolled, { passive: true });
  view.addEventListener("click", pressed, true);
  for (const move of MOVES) view.addEventListener(move, moved, { passive: true });
  // With its padding: the room at its end grows for what is said over the composer.
  grew.observe(list, { box: "border-box" });
  grew.observe(view);

  /** Far from the screen a row is not laid out, and its words are nowhere. */
  const lay = (row: HTMLElement | null) => {
    laid?.style.removeProperty("content-visibility");
    row?.style.setProperty("content-visibility", "visible");
    laid = row;
  };
  const show = (words: Range | null) => {
    shown = null;
    asOpened = false;
    lay(words?.startContainer.parentElement!.closest<HTMLElement>("[data-row]") ?? null);
    if (!words) {
      atEnd = isAtEnd();
      return hold();
    }
    stopGoing();
    showInside(view, words);
    if (!inSight(view, words)) view.scrollTop += offsetOf(words) - view.clientHeight * SHOWN_AT;
    atEnd = false;
    top = view.scrollTop;
    const row = words.startContainer.parentElement!;
    held = shown = placed(row);
    look();
  };

  const scroll: Scroll = {
    toEnd: () => {
      stopGoing();
      toEnd();
    },
    settle,
    look,
    show,
    place: () => {
      if (shown && asOpened) return from;
      shown = null;
      hold();
      return held && { row: held.row.dataset.row!, offset: held.offset };
    },
    stop: () => {
      letGo();
      clearTimeout(still);
      view.removeEventListener("touchstart", touched);
      view.removeEventListener("scroll", scrolled);
      view.removeEventListener("click", pressed, true);
      for (const move of MOVES) view.removeEventListener(move, moved);
      grew.disconnect();
    },
  };
  scrolls.set(view, scroll);
  return scroll;
}
