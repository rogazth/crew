import { mountAvatar, type AvatarOptions, type MountedAvatar, type RenderStatus } from "@meowsora/bloub-core/player";
import { writeFace, type Face } from "../lib/botFace";
import { isCalm } from "../lib/windowLook";
import { isMoving, still } from "../lib/windowMoves";
import { costs, isMeasured, isQuick, tellCost } from "./bloubLive";
import { drawPlain, lengthOf, lookMomentOf, momentOf, type BloubAct } from "./bloubPlay";
import { frameAt, RATE } from "./bloubRate";
import { GESTURE_LENGTH, type Gesture } from "./botGestures";
import type { BotMood } from "./botMood";
import { chatsRead } from "./transcripts";

/**
 * Bloubs drawn once and shown again. A face drawn live is drawn anew for each frame of the screen for as long as its bot
 * works, which without a graphics card takes whole cores. Here each thing a face does is drawn one time, a picture at
 * a time, kept, and shown wherever that face is. Where the device is quick enough it is what is there until the one that
 * is drawn live is (bloubLive.ts).
 */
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
/**
 * WebKit copies from a canvas the player hands its pictures to, what is on it before the last one: a bot got the face drawn before its own, or none, and kept it.
 * There a pen has a context of its own and draws straight into it. One at a time: a page is given few of them.
 */
const OWN_CONTEXT = /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent);
/** How long the first face waits for the chats that are being opened. */
const AFTER_CHATS_MS = 1000;
/** Gaze look grid: 7 yaw steps × 3 pitch steps. */
const YAW_STEPS = [-18, -12, -6, 0, 6, 12, 18] as const;
const PITCH_STEPS = [-12.75, 0, 12.75] as const;
const LOOK_GRID = 21;
/** Gaze smoothing time constant in ms. */
const GAZE_TAU = 90;
/** Degrees per gaze unit at the grid boundary. */
const MAX_YAW_LOOK = 21;
const MAX_PITCH_LOOK = 15;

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
  /** All 21 gaze-direction pictures for this face/act/dark: used for look blending. */
  look?: true;
  /** Mounted overlays watching this look film: makeRoom will not evict it while any are. */
  gazers: number;
  /** Overlays with the pointer over them: drives top priority in next(). */
  targeted: number;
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
  const film = kept ?? { scene, side, strip: null, length: Math.round(lengthOf(scene.act) * RATE), drawn: 0, once: scene.act in GESTURE_LENGTH, gazers: 0, targeted: 0, viewers: new Set(), asked: new Set() };
  // The last asked for goes to the end: those that go first are the ones not seen in longest.
  films.delete(key);
  films.set(key, film);
  return film;
}

function filmOfLook(scene: Scene): Film {
  const side = Math.round(scene.size * devicePixelRatio);
  const key = [writeFace(scene.face), scene.act, side, scene.dark, "look"].join();
  const kept = films.get(key);
  const film = kept ?? { scene, side, strip: null, length: LOOK_GRID, drawn: 0, once: false, look: true, gazers: 0, targeted: 0, viewers: new Set(), asked: new Set() };
  films.delete(key);
  films.set(key, film);
  return film;
}

/** Shows it on a canvas, still or moving, until what it returns is called. A picture of this face stays until the next one of it is ready. Another face is not left up. */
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

/**
 * Picture 0 of another film of this face, any size, the same act if there is one: any of them is this bot, while the one asked for is drawn.
 * Whether there was one. `shown` stays -1 and `data-shows` is not set: the real picture replaces this.
 */
function standIn(viewer: Viewer): boolean {
  const { canvas, film } = viewer;
  const { scene, side } = film;
  const faceKey = writeFace(scene.face);
  let found: Film | undefined;
  for (const other of films.values()) {
    if (other === film || !other.drawn || !other.strip || other.look) continue;
    if (writeFace(other.scene.face) !== faceKey || other.scene.dark !== scene.dark) continue;
    found = other;
    if (other.scene.act === scene.act) break;
  }
  if (!found?.strip) return false;
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const paper = canvas.getContext("2d")!;
  paper.clearRect(0, 0, side, side);
  paper.drawImage(found.strip, 0, 0, found.side, found.side, 0, 0, side, side);
  return true;
}

/** Nothing of this face was drawn yet: its shape and its colours, until the real picture, so a new canvas is not empty. */
function showPlain({ canvas, film }: Viewer) {
  const { side, scene } = film;
  if (canvas.width !== side) canvas.width = canvas.height = side;
  drawPlain(canvas.getContext("2d")!, scene.face, scene.act, 0, scene.size);
}

function show(viewer: Viewer, at: number) {
  const { canvas, film } = viewer;
  if (!film.strip || at >= film.drawn) {
    // A canvas that showed a picture keeps it: it is this bot's, or the face being made.
    if (viewer.shown < 0 && !standIn(viewer) && !canvas.dataset.shows) showPlain(viewer);
    return;
  }
  if (viewer.shown === at) return;
  const { side } = film;
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const paper = canvas.getContext("2d")!;
  paper.clearRect(0, 0, side, side);
  paper.drawImage(film.strip, (at % ROW) * side, Math.floor(at / ROW) * side, side, side, 0, 0, side, side);
  if (viewer.shown < 0) canvas.dataset.shows = film.scene.act;
  viewer.shown = at;
}

/** Crossfades two consecutive pictures on the viewer's canvas. */
function showCross(viewer: Viewer, A: number, B: number, w: number) {
  const { canvas, film } = viewer;
  if (!film.strip || Math.max(A, B) >= film.drawn) return;
  const { side } = film;
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const paper = canvas.getContext("2d")!;
  paper.clearRect(0, 0, side, side);
  paper.globalCompositeOperation = "lighter";
  paper.globalAlpha = 1 - w;
  paper.drawImage(film.strip, (A % ROW) * side, Math.floor(A / ROW) * side, side, side, 0, 0, side, side);
  paper.globalAlpha = w;
  paper.drawImage(film.strip, (B % ROW) * side, Math.floor(B / ROW) * side, side, side, 0, 0, side, side);
  paper.globalCompositeOperation = "source-over";
  paper.globalAlpha = 1;
  if (viewer.shown < 0) canvas.dataset.shows = film.scene.act;
  viewer.shown = A;
}

const moving = new Map<Element, Viewer>();
const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    const viewer = moving.get(target);
    if (!viewer) continue;
    viewer.onScreen = isIntersecting;
    if (isIntersecting) turn();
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

/** One clock for all of them, running every frame while some moving viewer is on screen. */
function turn() {
  if (turning) return;
  turning = true;
  let last: number | null = null;
  const tick = (now: number) => {
    if (!moving.size) {
      turning = false;
      return;
    }
    // All off screen: pause; the observer restarts when one comes back.
    if (![...moving.values()].some((v) => v.onScreen)) {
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
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function step(viewer: Viewer) {
  const { film, onEnd, moves } = viewer;
  const whole = film.drawn === film.length;
  if (!whole && !(onEnd && clock - viewer.came > LATE_MS)) return;
  viewer.since ??= clock;
  const t = (clock - viewer.since) / 1000;
  if (moves && whole) {
    const { A, B, w, ended } = frameAt(t, film.length, onEnd !== undefined);
    if (onEnd && ended) {
      unwatch(viewer);
      onEnd();
    } else if (viewer.onScreen) showCross(viewer, A, B, w);
  } else {
    const at = Math.floor(t * RATE + 0.01);
    if (onEnd && (!whole || at >= film.length)) {
      unwatch(viewer);
      onEnd();
    } else if (viewer.onScreen) show(viewer, at % film.length);
  }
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
    if (film.look && film.targeted) return film;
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
  // One that came while what a picture costs was being taken was turned away above, and would stay still for good.
  if (next()) void draw();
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
  if (plain || OWN_CONTEXT) return 1;
  if (film.once && film.viewers.size) return AT_ONCE;
  return !isMeasured() ? 1 : Math.min(AT_ONCE, Math.max(1, Math.floor(AT_ONCE_MS / costs())));
}

async function drawSome(film: Film) {
  const { side, scene } = film;
  // Look grid draws all pictures; a moving film draws all; a still draws one.
  const count = film.look ? film.length : movesOn(film) ? film.length : 1;
  const from = film.drawn;
  const ats = Array.from({ length: Math.min(atOnce(film), count - from) }, (_, nth) => from + nth);
  let pictures: HTMLCanvasElement[] = [];
  if (!plain) {
    try {
      if (film.look) {
        // Look grid: cannot fall back to plain canvas (no gaze in drawPlain); skip if WebGL unavailable.
        pictures = await Promise.all(
          ats.map((at, nth) => drawIn(scene, lookMomentOf(scene.face, scene.act, YAW_STEPS[at % 7]!, PITCH_STEPS[Math.floor(at / 7)]!), nth, ats.length === 1)),
        );
      } else {
        pictures = await Promise.all(ats.map((at, nth) => drawIn(scene, momentOf(scene.face, scene.act, at / RATE), nth, ats.length === 1)));
      }
    } catch {
      if (film.look) {
        // Mark fully drawn with no strip so drawGazeBlend returns early.
        film.drawn = film.length;
        return;
      }
      plain = document.createElement("canvas");
    }
  }
  if (plain && !film.look) {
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

async function drawIn({ face, size, dark }: Scene, opts: AvatarOptions, nth = 0, alone = true): Promise<HTMLCanvasElement> {
  const pen = penOf(face.coat, size, nth);
  const starts = frame().then(() => performance.now());
  pen.player.update({ ...opts, size, theme: dark ? "dark" : "light", onRenderStatus: pen.onRenderStatus });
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
    await drawIn(film.scene, momentOf(film.scene.face, film.scene.act, at)).catch(() => {});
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
  // The player takes the context a canvas already has. These are the ones it asks for itself (bloub-core, webgl/device).
  if (OWN_CONTEXT) canvas.getContext("webgl2", { depth: false, stencil: false, antialias: false, preserveDrawingBuffer: true });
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
  const idle = [...films].filter(([, { viewers, asked, gazers }]) => !viewers.size && !asked.size && !gazers);
  let bytes = idle.reduce((sum, [, film]) => sum + weigh(film), 0);
  for (const [key, film] of idle) {
    if (bytes <= ROOM_BYTES) return;
    films.delete(key);
    bytes -= weigh(film);
  }
}

const weigh = ({ strip }: Film) => (strip ? strip.width * strip.height * 4 : 0);

type GazeState = {
  canvas: HTMLCanvasElement;
  scene: Scene;
  target: { x: number; y: number } | null;
  gaze: { yaw: number; pitch: number };
};

const gazes = new Map<HTMLCanvasElement, GazeState>();
let gazing = false;
const NOOP = () => {};

/** Registers the overlay canvas for gaze animation. The look grid film is not asked for until the pointer enters. */
export function watchGaze(canvas: HTMLCanvasElement, scene: Scene) {
  gazes.set(canvas, { canvas, scene, target: null, gaze: { yaw: 0, pitch: 0 } });
  filmOfLook(scene).gazers++;
}

/** Moves the gaze target; starts the gaze loop if needed. */
export function aimGaze(canvas: HTMLCanvasElement, x: number, y: number) {
  const state = gazes.get(canvas);
  if (!state) return;
  if (!state.target) {
    const film = filmOfLook(state.scene);
    film.targeted++;
    if (!film.drawn) {
      film.asked.add(NOOP);
      void draw();
    }
  }
  state.target = { x, y };
  if (!gazing) gazeLoop();
}

/** Clears the target; the gaze settles back to centre. */
export function releaseGaze(canvas: HTMLCanvasElement) {
  const state = gazes.get(canvas);
  if (!state) return;
  if (state.target) filmOfLook(state.scene).targeted--;
  state.target = null;
}

/** Removes the overlay canvas from gaze tracking. */
export function unwatchGaze(canvas: HTMLCanvasElement) {
  const state = gazes.get(canvas);
  if (state) {
    const film = filmOfLook(state.scene);
    film.gazers--;
    if (state.target) film.targeted--;
  }
  canvas.parentElement?.removeAttribute("data-looking");
  gazes.delete(canvas);
  makeRoom();
}

/** Draws the bilinear blend of the 4 nearest look-grid pictures onto the overlay canvas. */
function drawGazeBlend(state: GazeState) {
  const film = filmOfLook(state.scene);
  if (!film.strip || film.drawn < LOOK_GRID) return;
  const { gaze, canvas } = state;
  const { side } = film;
  // Map gaze in degrees to grid coordinates [0, 6] (yaw) and [0, 2] (pitch).
  const yPos = Math.max(0, Math.min(6, (Math.max(-18, Math.min(18, gaze.yaw)) + 18) / 6));
  const pPos = Math.max(0, Math.min(2, (Math.max(-12.75, Math.min(12.75, gaze.pitch)) + 12.75) / 12.75));
  const yi0 = Math.min(5, Math.floor(yPos));
  const yi1 = yi0 + 1;
  const pi0 = Math.min(1, Math.floor(pPos));
  const pi1 = pi0 + 1;
  const wx = yPos - yi0;
  const wy = pPos - pi0;
  const corners: [number, number][] = [
    [pi0 * 7 + yi0, (1 - wx) * (1 - wy)],
    [pi0 * 7 + yi1, wx * (1 - wy)],
    [pi1 * 7 + yi0, (1 - wx) * wy],
    [pi1 * 7 + yi1, wx * wy],
  ];
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const paper = canvas.getContext("2d")!;
  paper.clearRect(0, 0, side, side);
  paper.globalCompositeOperation = "lighter";
  for (const [idx, w] of corners) {
    if (w <= 0) continue;
    paper.globalAlpha = w;
    paper.drawImage(film.strip, (idx % ROW) * side, Math.floor(idx / ROW) * side, side, side, 0, 0, side, side);
  }
  paper.globalCompositeOperation = "source-over";
  paper.globalAlpha = 1;
  state.canvas.parentElement?.setAttribute("data-looking", "");
}

/** Single rAF loop for all gaze animations. */
function gazeLoop() {
  if (gazing) return;
  gazing = true;
  let last: number | null = null;
  const tick = (now: number) => {
    if (isMoving()) {
      last = null;
      void still().then(() => requestAnimationFrame(tick));
      return;
    }
    const dt = last !== null ? Math.min(now - last, 100) : 0;
    last = now;
    let running = false;
    for (const state of gazes.values()) {
      const film = filmOfLook(state.scene);
      if (film.drawn < LOOK_GRID) {
        if (state.target) running = true;
        continue;
      }
      const tyaw = state.target ? state.target.x * MAX_YAW_LOOK : 0;
      const tpitch = state.target ? -state.target.y * MAX_PITCH_LOOK : 0;
      const alpha = dt > 0 ? 1 - Math.exp(-dt / GAZE_TAU) : 0;
      state.gaze.yaw += (tyaw - state.gaze.yaw) * alpha;
      state.gaze.pitch += (tpitch - state.gaze.pitch) * alpha;
      const settled = Math.abs(state.gaze.yaw) < 0.1 && Math.abs(state.gaze.pitch) < 0.1 && !state.target;
      if (!settled) {
        drawGazeBlend(state);
        running = true;
      } else {
        const { width } = state.canvas;
        if (width > 0) state.canvas.getContext("2d")?.clearRect(0, 0, width, width);
        state.canvas.parentElement?.removeAttribute("data-looking");
        state.gaze.yaw = 0;
        state.gaze.pitch = 0;
      }
    }
    if (running) requestAnimationFrame(tick);
    else gazing = false;
  };
  requestAnimationFrame(tick);
}
