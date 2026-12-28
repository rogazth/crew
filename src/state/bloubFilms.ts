import { mountAvatar, type MountedAvatar, type RenderStatus } from "@meowsora/bloub-core/player";
import { writeFace, type Face } from "../lib/botFace";
import { isCalm } from "../lib/windowLook";
import { isMoving, still } from "../lib/windowMoves";
import { costs, isMeasured, isQuick, tellCost } from "./bloubLive";
import { drawPlain, lengthOf, momentOf, type BloubAct } from "./bloubPlay";
import { GESTURE_LENGTH, type Gesture } from "./botGestures";
import type { BotMood } from "./botMood";
import { chatsRead } from "./transcripts";

/**
 * Bloubs drawn once and shown again. A face drawn live is drawn anew for each frame of the screen for as long as its bot
 * works, which without a graphics card takes whole cores. Here each thing a face does is drawn one time, a picture at
 * a time, kept, and shown wherever that face is. Where the device is quick enough it is what is there until the one that
 * is drawn live is (bloubLive.ts).
 */
const RATE = 15;
/** What those nobody is looking at may take together. */
const ROOM_BYTES = 24 * 1024 * 1024;
/** Its pictures are kept in rows of this many: no canvas is as wide as a long one would need. */
const ROW = 8;
/** What a bot does once is seen as it happens, or not this time. */
const LATE_MS = 1200;
/** Pictures drawn at once, each on a canvas of its own: one takes two frames of the screen, and so do these. */
const AT_ONCE = 4;
/** What those that nobody waits for may take together. */
const AT_ONCE_MS = 8;
/** How long the first face waits for the chats that are being opened. */
const AFTER_CHATS_MS = 1000;

/** What may come next is drawn ahead, or it would be late. */
const NEXT: Partial<Record<BloubAct, readonly Gesture[]>> = {
  listens: ["nods"],
  thinks: ["hops", "startles"],
  works: ["hops", "startles"],
  writes: ["hops", "startles"],
  asks: ["shakes", "nods"],
} satisfies Partial<Record<BotMood, readonly Gesture[]>>;

export type Scene = { face: Face; act: BloubAct; size: number; dark: boolean };

type Film = {
  scene: Scene;
  /** Its side, in the screen's own pixels. */
  side: number;
  /** Its pictures, in rows. */
  strip: HTMLCanvasElement | null;
  length: number;
  drawn: number;
  /** It is done once, and is drawn whole though nobody waits for it any more: the next time it is there. */
  once: boolean;
  viewers: Set<Viewer>;
  /** Told once it has a picture: whoever shows several at once waits for all of them. */
  asked: Set<() => void>;
};

type Viewer = {
  canvas: HTMLCanvasElement;
  film: Film;
  moves: boolean;
  /** Told once, when it has been through. */
  onEnd: (() => void) | undefined;
  /** When it came, and when it began to move, by the clock of the films. */
  came: number;
  since: number | null;
  shown: number;
  onScreen: boolean;
};

const films = new Map<string, Film>();

function filmOf(scene: Scene): Film {
  const side = Math.round(scene.size * devicePixelRatio);
  const key = [writeFace(scene.face), scene.act, side, scene.dark].join();
  const kept = films.get(key);
  const film = kept ?? { scene, side, strip: null, length: Math.round(lengthOf(scene.act) * RATE), drawn: 0, once: scene.act in GESTURE_LENGTH, viewers: new Set(), asked: new Set() };
  // The last asked for goes to the end: those that go first are the ones not seen in longest.
  films.delete(key);
  films.set(key, film);
  return film;
}

/** Shows it on a canvas, still or moving, until what it returns is called. What was there stays until there is something to show. */
export function showFilm(canvas: HTMLCanvasElement, scene: Scene, moves: boolean, onEnd?: () => void): () => void {
  const film = filmOf(scene);
  const viewer: Viewer = { canvas, film, moves, onEnd, came: clock, since: null, shown: -1, onScreen: true };
  film.viewers.add(viewer);
  show(viewer, 0);
  if (moves) {
    watch(viewer);
    turn();
  }
  if (!isQuick() && !isCalm()) for (const act of NEXT[scene.act] ?? []) filmOf({ ...scene, act });
  void draw();
  return () => {
    film.viewers.delete(viewer);
    unwatch(viewer);
    makeRoom();
  };
}

/** There is a picture of each of them. */
export const areDrawn = (scenes: readonly Scene[]) => scenes.every((scene) => filmOf(scene).drawn > 0);

/** Draws one picture of each and tells once all are there, until what it returns is called. */
export function drawAll(scenes: readonly Scene[], onDrawn: () => void): () => void {
  // The same one may be there more than once.
  const left = new Set(scenes.map(filmOf).filter(({ drawn }) => !drawn));
  let missing = left.size;
  const tell = () => void (--missing || onDrawn());
  for (const { asked } of left) asked.add(tell);
  if (missing) void draw();
  else onDrawn();
  return () => {
    for (const { asked } of left) asked.delete(tell);
    makeRoom();
  };
}

function show(viewer: Viewer, at: number) {
  const { canvas, film } = viewer;
  if (!film.strip || at >= film.drawn || viewer.shown === at) return;
  const { side } = film;
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const paper = canvas.getContext("2d")!;
  paper.clearRect(0, 0, side, side);
  paper.drawImage(film.strip, (at % ROW) * side, Math.floor(at / ROW) * side, side, side, 0, 0, side, side);
  if (viewer.shown < 0) canvas.dataset.shows = film.scene.act;
  viewer.shown = at;
}

const moving = new Map<Element, Viewer>();
const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    const viewer = moving.get(target);
    if (viewer) viewer.onScreen = isIntersecting;
  }
});

function watch(viewer: Viewer) {
  moving.set(viewer.canvas, viewer);
  seen.observe(viewer.canvas);
}

function unwatch(viewer: Viewer) {
  if (moving.get(viewer.canvas) !== viewer) return;
  moving.delete(viewer.canvas);
  seen.unobserve(viewer.canvas);
}

/** Milliseconds of film. It stops while the window is hidden, or moves: those frames are not the faces'. */
let clock = 0;
let turning = false;

/** One clock for all of them, which stops when none moves. The time that passed says which picture it is. */
function turn() {
  if (turning) return;
  turning = true;
  let last: number | null = null;
  const tick = (now: number) => {
    if (!moving.size) {
      turning = false;
      return;
    }
    if (isMoving()) {
      last = null;
      void still().then(() => requestAnimationFrame(tick));
      return;
    }
    // A window that was hidden had no frames meanwhile.
    if (last !== null) clock += Math.min(now - last, 250);
    last = now;
    for (const viewer of moving.values()) step(viewer);
    // Nothing runs until the next picture is due.
    const next = 1000 / RATE - (clock % (1000 / RATE));
    setTimeout(() => requestAnimationFrame(tick), Math.max(0, next - 8));
  };
  requestAnimationFrame(tick);
}

function step(viewer: Viewer) {
  const { film, onEnd } = viewer;
  const whole = film.drawn === film.length;
  if (!whole && !(onEnd && clock - viewer.came > LATE_MS)) return;
  viewer.since ??= clock;
  const at = Math.floor(((clock - viewer.since) / 1000) * RATE + 0.01);
  if (onEnd && (!whole || at >= film.length)) {
    unwatch(viewer);
    onEnd();
  } else if (viewer.onScreen) show(viewer, at % film.length);
}

const movesOn = (film: Film) => film.once || [...film.viewers].some(({ moves }) => moves);

/** What is happening now goes first, then whoever has nothing to show, then those that wait to be shown together, and what may come next is the last. */
function next(): Film | undefined {
  let first: Film | undefined;
  let asked: Film | undefined;
  let ahead: Film | undefined;
  let rest: Film | undefined;
  for (const film of films.values()) {
    if (film.drawn === film.length) continue;
    if (film.once && film.viewers.size) return film;
    if (film.once) ahead ??= film;
    if (!film.drawn && film.asked.size) asked ??= film;
    if (!film.viewers.size) continue;
    if (!film.drawn) first ??= film;
    if (movesOn(film)) rest ??= film;
  }
  return first ?? asked ?? rest ?? ahead;
}

let drawing = false;

async function draw() {
  if (drawing) return;
  drawing = true;
  try {
    // The first one can hold the window for almost half a second, where there is no graphics card.
    if (!pens.size) {
      await chatsRead(AFTER_CHATS_MS);
      await frame();
      await frame();
    }
    for (let film = next(); film; film = next()) {
      await quiet(isAwaited(film));
      const began = performance.now();
      await drawSome(film);
      // As long at rest as at work: the window has what it needs meanwhile. What happens now does not wait.
      if (film.drawn > 1 && !(film.once && film.viewers.size)) await new Promise((done) => setTimeout(done, performance.now() - began));
    }
    await tellRest();
  } finally {
    drawing = false;
  }
}

const AFTER_KEY_MS = 200;
let pressed = -Infinity;
addEventListener("keydown", () => void (pressed = performance.now()), { capture: true, passive: true });

/** Somebody is at it now: it is something done once, or there is nothing of it to show yet. */
const isAwaited = (film: Film) => (film.viewers.size > 0 && (film.once || !film.drawn)) || film.asked.size > 0;

/** Until the window is still, and has nothing else to do. A window that always has something does not leave a face without what it is on. */
async function quiet(awaited = false) {
  await still();
  // A key shows at once, and what comes of it after.
  for (let left = pressed + AFTER_KEY_MS - performance.now(); left > 0; left = pressed + AFTER_KEY_MS - performance.now()) await new Promise((done) => setTimeout(done, left));
  await new Promise((done) => requestIdleCallback(done, { timeout: awaited ? 50 : 500 }));
}

/** One at a time until it is known how long one takes, unless it is being waited for. */
function atOnce(film: Film): number {
  if (plain) return 1;
  if (film.once && film.viewers.size) return AT_ONCE;
  return !isMeasured() ? 1 : Math.min(AT_ONCE, Math.max(1, Math.floor(AT_ONCE_MS / costs())));
}

async function drawSome(film: Film) {
  const { side, scene } = film;
  const count = movesOn(film) ? film.length : 1;
  const from = film.drawn;
  const ats = Array.from({ length: Math.min(atOnce(film), count - from) }, (_, nth) => from + nth);
  let pictures: HTMLCanvasElement[] = [];
  if (!plain) {
    try {
      pictures = await Promise.all(ats.map((at, nth) => drawIn(scene, at / RATE, nth, ats.length === 1)));
    } catch {
      plain = document.createElement("canvas");
    }
  }
  if (plain) {
    ats.length = 1;
    plain.width = plain.height = side;
    drawPlain(plain.getContext("2d")!, scene.face, scene.act, from / RATE, scene.size);
    pictures = [plain];
  }
  // A window that was hidden meanwhile may not have drawn them.
  if (document.hidden) return;
  const wide = side * Math.min(ROW, count);
  if (!film.strip || film.strip.width < wide) {
    const strip = document.createElement("canvas");
    strip.width = wide;
    strip.height = side * Math.ceil(count / ROW);
    if (film.strip) strip.getContext("2d")!.drawImage(film.strip, 0, 0);
    film.strip = strip;
  }
  const strip = film.strip.getContext("2d")!;
  for (const [nth, at] of ats.entries()) strip.drawImage(pictures[nth]!, (at % ROW) * side, Math.floor(at / ROW) * side, side, side);
  film.drawn = from + ats.length;
  if (from) return;
  for (const viewer of film.viewers) show(viewer, 0);
  for (const tell of film.asked) tell();
  film.asked.clear();
}

/** What draws them once it is known that there is no WebGL. */
let plain: HTMLCanvasElement | null = null;

async function drawIn({ face, act, size, dark }: Scene, at: number, nth = 0, alone = true): Promise<HTMLCanvasElement> {
  const pen = penOf(face.coat, size, nth);
  const starts = frame().then(() => performance.now());
  pen.player.update({ ...momentOf(face, act, at), size, theme: dark ? "dark" : "light", onRenderStatus: pen.onRenderStatus });
  const drawn = frame();
  const first = pen.drew === 0;
  await pen.ready;
  if (first) await frame();
  else {
    const began = await starts;
    await drawn;
    if (alone && !isMeasured()) tellCost(timeOf(pen.canvas, began));
  }
  pen.drew += 1;
  return pen.canvas;
}

let gauge: CanvasRenderingContext2D | null = null;

/** How long what is on a canvas took since then. Whoever draws it does so later, unless a pixel of it is asked for; what asking takes is not counted. */
function timeOf(canvas: HTMLCanvasElement, began: number): number {
  gauge ??= document.createElement("canvas").getContext("2d")!;
  const ask = () => {
    gauge!.drawImage(canvas, 0, 0, 1, 1);
    gauge!.getImageData(0, 0, 1, 1);
    return performance.now();
  };
  const done = ask();
  return Math.max(0, done - began - (ask() - done));
}

/** With few faces to draw, some are drawn again only to know how long it takes. */
async function tellRest() {
  for (let at = 0; !plain && !isMeasured(); at = (at + 0.1) % 1) {
    const film = films.values().next().value;
    if (!film || document.hidden) return;
    await quiet();
    await drawIn(film.scene, at).catch(() => {});
  }
}

const frame = () => new Promise<number>((done) => requestAnimationFrame(done));

type Pen = { canvas: HTMLCanvasElement; player: MountedAvatar; onRenderStatus: (status: RenderStatus) => void; ready: Promise<void>; /** Pictures so far. The first takes what getting ready does. */ drew: number };
const pens = new Map<string, Pen>();

/** What draws those of a coat, out of sight: it only draws on a page, and where it could be seen. */
function penOf(coat: Face["coat"], size: number, nth: number): Pen {
  const key = `${coat} ${nth}`;
  const kept = pens.get(key);
  if (kept) return kept;
  const canvas = document.createElement("canvas");
  canvas.ariaHidden = "true";
  canvas.style.cssText = "position:fixed;left:0;top:0;opacity:0;pointer-events:none;z-index:-1";
  document.body.append(canvas);
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const ready = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const onRenderStatus = (status: RenderStatus) => {
    if (status === "ready") resolve();
    else if (status === "unavailable") reject(new Error("no WebGL"));
  };
  const pen = { canvas, player: mountAvatar(canvas, { material: coat, size, paused: true, onRenderStatus }), onRenderStatus, ready, drew: 0 };
  pens.set(key, pen);
  return pen;
}

function makeRoom() {
  const idle = [...films].filter(([, { viewers, asked }]) => !viewers.size && !asked.size);
  let bytes = idle.reduce((sum, [, film]) => sum + weigh(film), 0);
  for (const [key, film] of idle) {
    if (bytes <= ROOM_BYTES) return;
    films.delete(key);
    bytes -= weigh(film);
  }
}

const weigh = ({ strip }: Film) => (strip ? strip.width * strip.height * 4 : 0);
