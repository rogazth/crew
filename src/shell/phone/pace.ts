import { drawersOpen } from "../../kit/drawers";
import { onMedia, PHONE } from "../../lib/media";
import { PHONE_RELEASE } from "../../lib/phoneHost";
import { useFrame } from "../../state/frame";
import { useSettings } from "../../state/settings";
import { activeTab, stripOf, useTabs } from "../../state/tabs";
import { chatOf } from "../../state/transcripts";
import { useWorkspaces } from "../../state/workspaces";
import { intervals, iosOf, releaseOf, type Kind } from "./paceRead";

/**
 * How many frames the phone's page gets while it is used. Nothing of it is shown.
 *
 * WebKit can scroll on another thread. What is counted here is the main thread's
 * requestAnimationFrame, not the frames the compositor paints: a low number can be
 * the main thread being busy while the scroll still looks smooth. Read it that way.
 * The idle interval is taken once, with nothing moving, because iOS in Low Power Mode
 * holds a page at 30 a second and that is not a stall.
 *
 * Only while something moves, and only the class of that move and numbers. No names,
 * no routes, no ids, nothing that was on screen. At rest there is no frame callback
 * and no timer: a batch goes out when the page hides, and at most once a minute when
 * a move has just ended and the page is still up.
 */

/** Gaps kept for one move. Past this the move is cut and the same array starts again, so a long scroll never allocates. */
const CAP = 2048;
/** Frames with no fresh news, and the move is over. A couple, so the tail is short. */
const QUIET = 3;
/** How many idle gaps make the interval. */
const IDLE = 8;
const MINUTE = 60_000;
const KEPT = 40;

const round = (n: number) => Math.round(n * 10) / 10;

type Move = { kind: Kind; ms: number; frames: number; mid: number; p95: number; worst: number; at: number; writing: 0 | 1 };

type Open = {
  kind: Kind;
  t0: number;
  last: number;
  gaps: Float64Array;
  n: number;
  frames: number;
  writing: 0 | 1;
  quiet: number;
  /** Animations still running: the move is not over while one is. */
  held: number;
};

let hearing = false;
const open = new Map<Kind, Open>();
let raf = 0;
let idleRaf = 0;
let idling = false;
let idle: number | null = null;
let pending: Move[] = [];
let sentAt = -MINUTE;
const seen = new WeakSet<Animation>();

/** A screen moves. With no promise, it moved just now. With one, it moves until that settles. Anywhere but the phone's page this is nothing. */
export function screenMoves(done?: Promise<unknown>) {
  if (!hearing) return;
  mark("pass");
  if (!done) return;
  const one = open.get("pass");
  if (!one) return;
  one.held += 1;
  const finish = () => {
    one.held -= 1;
  };
  done.then(finish, finish);
}

/** An agent was writing in the chat that is on screen. A chat under the list, the settings or a drawer is not that. */
function agentWriting(): boolean {
  if (useFrame.getState().peek !== "no" || useSettings.getState().open || drawersOpen() > 0) return false;
  const tab = activeTab(stripOf(useTabs.getState(), useWorkspaces.getState().activeId));
  if (tab.kind !== "session") return false;
  const chat = chatOf(tab.sessionId);
  if (!chat.working || chat.later) return false;
  let last: string | undefined;
  for (let i = chat.rows.length - 1; i >= 0; i--) {
    const id = chat.rows[i];
    if (id !== undefined && chat.row.get(id)?.kind !== "line") {
      last = id;
      break;
    }
  }
  if (!last) return false;
  const row = chat.row.get(last);
  if (!row || row.kind !== "said" || row.by !== "agent") return false;
  return chat.blocks.get(last)?.streaming === true;
}

function begin(kind: Kind): Open {
  const one: Open = { kind, t0: 0, last: 0, gaps: new Float64Array(CAP), n: 0, frames: 0, writing: agentWriting() ? 1 : 0, quiet: 0, held: 0 };
  open.set(kind, one);
  wake();
  return one;
}

function mark(kind: Kind) {
  const one = open.get(kind) ?? begin(kind);
  one.quiet = 0;
  wake();
}

function wake() {
  if (idling) {
    idling = false;
    if (idleRaf) cancelAnimationFrame(idleRaf);
    idleRaf = 0;
  }
  if (raf === 0) raf = requestAnimationFrame(step);
}

function remember(one: Open) {
  const stats = intervals(one.gaps, one.n);
  if (!stats || one.frames < 2) return;
  const ms = Math.round(one.last - one.t0);
  if (ms < 0) return;
  pending.push({ kind: one.kind, ms, frames: one.frames, mid: round(stats.mid), p95: round(stats.p95), worst: round(stats.worst), at: Math.round(stats.at), writing: one.writing || agentWriting() ? 1 : 0 });
  if (pending.length > KEPT) pending.splice(0, pending.length - KEPT);
}

/** The array is full: keep what it holds and start it again, so the move goes on in the same object. */
function segment(one: Open, now: number) {
  remember(one);
  one.t0 = now;
  one.last = now;
  one.frames = 1;
  one.n = 0;
  one.quiet = 0;
  one.writing = one.writing || agentWriting() ? 1 : 0;
}

function seal(kind: Kind) {
  const one = open.get(kind);
  if (!one) return;
  open.delete(kind);
  remember(one);
  if (open.size > 0) return;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  due(false);
  sampleIdle();
}

function step(now: number) {
  raf = 0;
  for (const kind of [...open.keys()]) {
    const one = open.get(kind);
    if (!one) continue;
    if (one.t0 === 0) {
      one.t0 = now;
      one.last = now;
      one.frames = 1;
    } else {
      if (one.n < one.gaps.length) one.gaps[one.n++] = now - one.last;
      one.last = now;
      one.frames += 1;
      if (one.n >= one.gaps.length) segment(one, now);
    }
    if (one.held === 0) one.quiet += 1;
    if (one.held === 0 && one.quiet >= QUIET) seal(kind);
  }
  if (open.size > 0) raf = requestAnimationFrame(step);
  else if (hearing && raf === 0) sampleIdle();
}

function sampleIdle() {
  if (idle !== null || idling || open.size > 0 || !hearing || document.visibilityState !== "visible") return;
  idling = true;
  const gaps = new Float64Array(IDLE);
  let n = 0;
  let last = 0;
  const again = (now: number) => {
    idleRaf = 0;
    if (!idling || !hearing || document.visibilityState !== "visible" || open.size > 0) {
      idling = false;
      return;
    }
    if (last !== 0 && n < gaps.length) gaps[n++] = now - last;
    last = now;
    if (n < gaps.length) {
      idleRaf = requestAnimationFrame(again);
      return;
    }
    idling = false;
    const mid = intervals(gaps, n)?.mid ?? 0;
    if (mid > 0) idle = round(mid);
  };
  idleRaf = requestAnimationFrame(again);
}

function due(force: boolean) {
  if (pending.length === 0 && !(force && idle !== null)) return;
  if (!force && performance.now() - sentAt < MINUTE) return;
  const moves = pending;
  pending = [];
  const body: { moves: Move[]; idle?: number; ios?: number[]; release?: string } = { moves };
  if (idle !== null) body.idle = idle;
  const ios = iosOf(navigator.userAgent);
  if (ios) body.ios = ios;
  const release = releaseOf(PHONE_RELEASE);
  if (release) body.release = release;
  sentAt = performance.now();
  send(JSON.stringify(body));
}

function send(body: string) {
  const blob = new Blob([body], { type: "application/json" });
  if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon("/__crew/pace", blob)) return;
  void fetch("/__crew/pace", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
}

function kindOf(target: EventTarget | null): Kind | null {
  if (!(target instanceof Element)) return null;
  if (target.matches(".talk-view")) return "chat";
  if (target.matches(".win-list")) return "list";
  return "scroll";
}

function onScroll(event: Event) {
  const kind = kindOf(event.target);
  if (kind) mark(kind);
}

function onScrollEnd(event: Event) {
  const kind = kindOf(event.target);
  if (!kind) return;
  const one = open.get(kind);
  if (one && one.frames >= 2) seal(kind);
}

function isDrawer(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-drawer]") !== null;
}

function onTransition(event: Event) {
  if (!(event instanceof TransitionEvent) || event.propertyName !== "translate" || !isDrawer(event.target)) return;
  if (event.type === "transitionrun") {
    const one = open.get("drawer") ?? begin("drawer");
    one.held += 1;
    one.quiet = 0;
    wake();
    return;
  }
  const one = open.get("drawer");
  if (one && one.held > 0) one.held -= 1;
}

/** A Web Animations move, not a CSS transition: those are heard on their own events, so one is not counted twice. */
function holdWeb(anim: Animation) {
  if (seen.has(anim) || anim.playState === "finished" || (typeof CSSTransition !== "undefined" && anim instanceof CSSTransition)) return;
  seen.add(anim);
  const one = open.get("drawer") ?? begin("drawer");
  one.held += 1;
  one.quiet = 0;
  wake();
  const finish = () => {
    one.held -= 1;
  };
  anim.finished.then(finish, finish);
}

function onAttr(records: MutationRecord[]) {
  for (let i = 0; i < records.length; i++) {
    const el = records[i]?.target;
    if (!(el instanceof HTMLElement)) continue;
    const name = records[i]?.attributeName;
    if (name === "data-dragged") {
      if (el.hasAttribute("data-dragged")) mark("drawer");
      continue;
    }
    const card = el.matches(".floats") ? el : el.querySelector(":scope > .floats");
    if (!(card instanceof HTMLElement)) continue;
    for (const anim of card.getAnimations()) holdWeb(anim);
  }
}

function onTouch(event: Event) {
  const target = event.target;
  if (target instanceof Element && target.closest("[data-dragged]")) mark("drawer");
}

function onHide() {
  if (document.visibilityState !== "hidden") {
    sampleIdle();
    return;
  }
  idling = false;
  if (idleRaf) cancelAnimationFrame(idleRaf);
  idleRaf = 0;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  for (const kind of [...open.keys()]) {
    const one = open.get(kind);
    open.delete(kind);
    if (one) remember(one);
  }
  due(true);
}

function listen(): () => void {
  hearing = true;
  const observer = new MutationObserver(onAttr);
  observer.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ["data-dragged", "data-starting-style", "data-ending-style", "data-under"] });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("scrollend", onScrollEnd, { capture: true, passive: true });
  document.addEventListener("transitionrun", onTransition, { capture: true, passive: true });
  document.addEventListener("transitionend", onTransition, { capture: true, passive: true });
  document.addEventListener("transitioncancel", onTransition, { capture: true, passive: true });
  document.addEventListener("touchmove", onTouch, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onHide);
  sampleIdle();
  return () => {
    hearing = false;
    observer.disconnect();
    document.removeEventListener("scroll", onScroll, { capture: true });
    document.removeEventListener("scrollend", onScrollEnd, { capture: true });
    document.removeEventListener("transitionrun", onTransition, { capture: true });
    document.removeEventListener("transitionend", onTransition, { capture: true });
    document.removeEventListener("transitioncancel", onTransition, { capture: true });
    document.removeEventListener("touchmove", onTouch, { capture: true });
    document.removeEventListener("visibilitychange", onHide);
    if (raf) cancelAnimationFrame(raf);
    if (idleRaf) cancelAnimationFrame(idleRaf);
    raf = 0;
    idleRaf = 0;
    idling = false;
    for (const kind of [...open.keys()]) {
      const one = open.get(kind);
      open.delete(kind);
      if (one) remember(one);
    }
    due(true);
  };
}

let armed: (() => void) | null = null;

/** On a phone (`[data-phone]`), and only on the page scripts/phone serves. Off that, nothing is listened to. */
export function startPace() {
  if (!PHONE_RELEASE) return;
  const apply = () => {
    const on = document.documentElement.hasAttribute("data-phone");
    if (on && !armed) armed = listen();
    if (!on && armed) {
      const stop = armed;
      armed = null;
      stop();
    }
  };
  apply();
  onMedia(PHONE, apply);
}
