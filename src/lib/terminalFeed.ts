/**
 * How fast terminals are drawn. All of them share one window with everything else, so what they print is parsed in small pieces, for a few
 * milliseconds of each frame: the ones on screen first, and the others now and then. What is not parsed yet is not told as read, and its
 * machine stops the program after so much of it (`pty_ack`).
 */

/** Parsed at once. About a millisecond. */
const PIECE = 32 * 1024;
const FRAME = 16;
/** Of each frame, for those on screen. */
const SHOWN = 6;
/** Of every so long, for all those that are not. */
const HIDDEN = 6;
const HIDDEN_EVERY = 100;
/** A window nobody sees has slow timers: what it missed is made up for, but never for longer than this. */
const HIDDEN_MOST = 48;
/** What one that is not on screen may hold unread before its program waits. */
const SLACK = 256 * 1024;

type Parse = (bytes: Uint8Array, done: () => void) => void;

const waiting = { shown: new Set<Feed>(), hidden: new Set<Feed>() };
let working: { feed: Feed; next: () => void } | null = null;
let frame = { from: -Infinity, spent: 0 };
let hiddenAt = -Infinity;
let ahead = false;
let later: ReturnType<typeof setTimeout> | null = null;

const now = () => performance.now();
const unseen = () => typeof document !== "undefined" && document.hidden;

export class Feed {
  private held: Uint8Array[] = [];
  /** Not parsed yet. */
  private left = 0;
  private read = 0;
  private told = 0;
  private turn = 0;
  private closed = false;

  /** `parse` says when a piece is; `tell` takes how much of all it was given is read, for its machine to send more. */
  constructor(
    private readonly parse: Parse,
    private readonly tell: (read: number) => void,
    private shown = false,
  ) {}

  push(bytes: Uint8Array) {
    if (this.closed || bytes.length === 0) return;
    this.held.push(bytes);
    this.left += bytes.length;
    this.say();
    this.wait();
  }

  show(shown: boolean) {
    if (this.shown === shown) return;
    this.shown = shown;
    this.say();
    this.wait();
  }

  /** What follows is counted from here: another program, or a part that never came. */
  restart(at: number) {
    this.held = [];
    this.left = 0;
    this.read = this.told = at;
    this.turn++;
  }

  close() {
    this.closed = true;
    this.held = [];
    this.left = 0;
    this.wait();
    // Its last piece will never be said to be parsed.
    if (working?.feed === this) working.next();
  }

  get seen(): boolean {
    return this.shown && !unseen();
  }

  /** Parses one piece and goes on to `next`. */
  step(next: () => void) {
    const first = this.held[0]!;
    const piece = first.subarray(0, PIECE);
    if (piece.length === first.length) this.held.shift();
    else this.held[0] = first.subarray(PIECE);
    this.left -= piece.length;
    const { turn } = this;
    this.parse(piece, () => {
      if (this.closed) return;
      // Unless it started over meanwhile.
      if (this.turn === turn) this.read += piece.length;
      this.say();
      next();
    });
  }

  /** In its place among those that wait, if it does. */
  wait() {
    waiting.shown.delete(this);
    waiting.hidden.delete(this);
    if (this.left === 0) return;
    waiting[this.seen ? "shown" : "hidden"].add(this);
    plan();
  }

  private say() {
    const read = this.read + (this.seen ? 0 : Math.min(this.left, SLACK));
    // Never a lot untold when all is read: its machine sends more only under 32 KB.
    if (read - this.told < (this.left === 0 ? PIECE / 4 : PIECE * 2)) return;
    this.told = read;
    this.tell(read);
  }
}

/** Parses what waits, or sees to it that it is soon. */
function plan() {
  if (working) return;
  if (waiting.shown.size > 0) {
    const at = now();
    if (at - frame.from >= FRAME) frame = { from: at, spent: 0 };
    if (frame.spent < SHOWN) return work(waiting.shown, SHOWN - frame.spent, (took) => (frame.spent += took));
    if (!ahead) {
      ahead = true;
      requestAnimationFrame(() => {
        ahead = false;
        frame = { from: now(), spent: 0 };
        plan();
      });
    }
  }
  if (waiting.hidden.size === 0) return;
  const since = now() - hiddenAt;
  if (since >= HIDDEN_EVERY) {
    const most = Math.min(HIDDEN_MOST, (HIDDEN * Math.min(since, 60_000)) / HIDDEN_EVERY);
    return work(waiting.hidden, unseen() ? most : HIDDEN, () => (hiddenAt = now()));
  }
  later ??= setTimeout(() => {
    later = null;
    plan();
  }, HIDDEN_EVERY - since);
}

/** Parses, a piece of each in turn, for `most` milliseconds. */
function work(of: Set<Feed>, most: number, done: (took: number) => void) {
  const began = now();
  const next = () => {
    const [feed] = of;
    const took = now() - began;
    if (feed && took < most) {
      of.delete(feed);
      working = { feed, next };
      feed.step(() => {
        feed.wait();
        next();
      });
      return;
    }
    working = null;
    done(took);
    plan();
  };
  next();
}

// Those on screen are not while the window is hidden, and a frame that was asked for does not come.
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    for (const feed of [...waiting.shown, ...waiting.hidden]) feed.wait();
  });
