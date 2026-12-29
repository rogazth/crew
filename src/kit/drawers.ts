import { moves } from "../lib/windowMoves";
import { goBack, SPRING, takeBack } from "./behind";

/** What is open over the window of a phone, the newest last: each popup of the kit is a drawer there (DrawerHead), and each dialog too. */
type Drawer = {
  /** What says whether it is open (`data-open`), as Base UI does. */
  root: HTMLElement;
  /** What goes up and down. */
  card: HTMLElement;
  /** What floats, and not a dialog. */
  popup: boolean;
};

const drawers: Drawer[] = [];
const watchers = new Set<() => void>();

const live = () => drawers.filter(({ root }) => root.isConnected && root.hasAttribute("data-open"));

export const drawersOpen = (): number => live().length;

/** Hears when one comes. The answer stops it. */
export function onDrawer(came: () => void): () => void {
  watchers.add(came);
  return () => watchers.delete(came);
}

const LINES = "[role^=menuitem], [role=option], [aria-haspopup]";

/** The drawer itself has the focus as one comes to it, and none of its lines, whatever gave it to one: what reads the screen starts from its name. */
function enter({ root, card, popup }: Drawer) {
  if (!popup) return;
  // The keyboard does not come for a search nobody asked for.
  const find = card.querySelector<HTMLElement>("[data-find]");
  if (find) find.inert = true;
  // By then what opened it, or left it, has said where the focus goes.
  setTimeout(() => {
    if (find) find.inert = false;
    if (!root.hasAttribute("data-open") || root.hasAttribute("data-under") || (document.activeElement !== document.body && !document.activeElement?.matches(LINES))) return;
    const list = card.querySelector<HTMLElement>("[role=menu], [role=listbox]");
    // One with a search hands what focus it gets to the search: its list does not.
    const named = list && (find || !card.matches("[role]:not([role=presentation])")) ? list : card;
    if (!named.hasAttribute("tabindex")) named.tabIndex = -1;
    named.focus({ preventScroll: true });
  }, 60);
}

/** What dims the window behind them: one for all, so it stays as one takes the place of another. */
let veil: HTMLElement | null = null;
let looking = 0;
/** A finger has one of them, and the window behind goes with it. */
let taken = false;

/** Whether one is there, and not on its way out. */
const stays = () => live().some(({ root }) => !root.hasAttribute("data-gone"));

/** One is seen at a time, as cards of a pile: what is under the newest went down for it, and comes up again as that one leaves. */
function settle() {
  looking = 0;
  const open = live();
  open.forEach(({ root }, at) => {
    const under = at < open.length - 1;
    // All of them go: none comes up on the way.
    if (root.hasAttribute("data-gone") || root.hasAttribute("data-under") === under) return;
    root.setAttribute("data-turned", "");
    root.toggleAttribute("data-under", under);
    if (!under) enter(open[at]!);
  });
  veil?.toggleAttribute("data-on", open.length > 0);
  const on = stays();
  if (!on || !taken) goBack(on);
}
/** Once what React does with the same press is done. */
const settleSoon = () => (looking ||= requestAnimationFrame(settle));
let closing: MutationObserver | undefined;

/** One that stays drawn once it is closed, as the list of a field, is the newest again as it opens. */
function turned(changes: MutationRecord[]) {
  for (const { target, oldValue } of changes) {
    const at = drawers.findIndex(({ root }) => root === target);
    if (at >= 0 && oldValue === null && drawers[at]!.root.hasAttribute("data-open")) drawers.push(...drawers.splice(at, 1));
  }
  settleSoon();
}

function dim() {
  if (!veil?.isConnected) {
    veil = document.createElement("div");
    veil.className = "drawer-veil";
    document.body.prepend(veil);
    // It starts from nothing.
    veil.getBoundingClientRect();
  }
}

const leave = ({ card }: Drawer) => card.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

/** The newest one goes, or asks first, as with Escape. What took the place of what was in it goes back to that. */
export function closeDrawer() {
  const last = live().at(-1);
  if (!last) return;
  const back = last.popup && last.card.querySelector<HTMLElement>(":scope > .drawer-head > [data-on]");
  if (back) back.click();
  else leave(last);
}

/** The one on top and those it was opened from, that go together: a dialog, which may hold something half done, stays. */
const pages = () => {
  const all = live();
  const from = all.findLastIndex(({ popup }) => !popup);
  return from === all.length - 1 ? all.slice(-1) : all.slice(from + 1);
};

function closePages(left = pages()) {
  const all = [...left];
  // Seen to go together: the ones under it are not drawn on the way.
  all.forEach(({ root }) => root.setAttribute("data-gone", ""));
  const next = () => {
    const one = left.pop();
    if (!one) return;
    if (one.root.hasAttribute("data-open")) leave(one);
    setTimeout(next, 20);
  };
  next();
  // One that asked something first is still there.
  setTimeout(() => {
    all.forEach(({ root }) => root.removeAttribute("data-gone"));
    settle();
  }, STAYS);
}

/** All of them, for what was asked for from outside of them. */
export const closeDrawers = () => closePages(live());

/** A drag this long lets go of it, or a quick one that would have been, going on this many ms. */
const FAR = 110;
const GOES_ON = 160;
/** A finger that was still for this long before it left threw nothing. */
const STILL = 80;
/** What is still there after this did not go. */
const STAYS = 400;

const isHeld = (target: Element) => target.closest("[role=slider], input[type=range], textarea, .cm-editor") !== null;

/** Whether what is under the finger, up to the card, is at its top: then down is for the drawer. The bar stays put, so a finger on it takes the drawer wherever the rest has gone. */
function atTop(target: Element, card: HTMLElement): boolean {
  if (target.closest(".drawer-grip")) return true;
  for (let one: Element | null = target; one; one = one.parentElement) {
    if (one.scrollTop > 0) return false;
    if (one === card) break;
  }
  return true;
}

/** Whether what is under the finger goes on under what is seen of it: then up is for the scroll. */
function scrolls(target: Element, card: HTMLElement): boolean {
  for (let one: Element | null = target; one; one = one.parentElement) {
    if (one.scrollHeight > one.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(one).overflowY)) return true;
    if (one === card) break;
  }
  return false;
}

/** The curve of the spring, that starts as fast as the finger left it: `speed` in px a ms, over what is left. */
function thrown(speed: number, left: number): string {
  const slope = left > 0 ? (speed * SPRING) / left : 0;
  return slope > 1.85 ? `cubic-bezier(0.2, ${Math.min(1, 0.2 * slope).toFixed(3)}, 0.2, 1)` : "var(--spring)";
}

/** It follows the finger, from where it was if it was still moving, and goes or comes back as fast as it was let go. Up it gives a little. */
function followFinger(card: HTMLElement): () => void {
  let from: { x: number; y: number; free: boolean; up: boolean; low: number } | null = null;
  /** Where the finger was of late. */
  let trail: { at: number; y: number }[] = [];
  let down = 0;
  let held = false;
  let caught = false;
  let resting = 0;
  /** Puts the window behind where the card is. Not with another card under this one, that comes up as it goes. */
  let behind: ((down: number) => void) | null = null;
  const put = (y: string) => (card.style.translate = y);
  const lowNow = () => parseFloat(getComputedStyle(card).translate.split(" ")[1] ?? "0") || 0;
  /** Where it is now is where it stays, for the finger to take it from there. */
  const seize = () => {
    clearTimeout(resting);
    down = lowNow();
    put(`0 ${down}px`);
    card.setAttribute("data-dragged", "");
    card.getAnimations().forEach((one) => one.cancel());
    taken = stays() && pages().length === live().length;
    behind = taken ? takeBack(down, card.offsetHeight) : null;
  };
  /** By itself again, from where the finger left it: to its place, or out. */
  const letGo = (out: boolean, speed = 0) => {
    held = caught = false;
    from = null;
    const curve = thrown(out ? speed : -speed, out ? card.offsetHeight - down : down);
    card.style.transition = `translate ${SPRING}ms ${curve}`;
    card.removeAttribute("data-dragged");
    put(out ? "0 100%" : "0 0");
    taken = false;
    if (behind) goBack(!out && stays(), curve);
    behind = null;
    resting = window.setTimeout(() => {
      put("");
      card.style.transition = "";
    }, SPRING);
  };
  const stay = () => (held || caught) && letGo(false);
  const start = ({ touches, target, timeStamp }: TouchEvent) => {
    if (touches.length !== 1 || card.hasAttribute("data-stays")) {
      stay();
      from = null;
      return;
    }
    const over = target as Element;
    const { clientX: x, clientY: y } = touches[0]!;
    if (card.getAnimations().some(({ playState }) => playState === "running") && lowNow() > 1) {
      caught = true;
      seize();
    }
    from = { x, y, free: caught || (!isHeld(over) && atTop(over, card)), up: caught || !scrolls(over, card), low: 0 };
    trail = [{ at: timeStamp, y }];
  };
  const move = (event: TouchEvent) => {
    if (!from?.free) return;
    const { clientX, clientY } = event.touches[0]!;
    if (!held) {
      const moved = clientY - from.y;
      if (moved === 0 && clientX === from.x) return;
      // The first move says whose it is: the scroll's, once it starts, cannot be taken from it.
      if ((from.up ? Math.abs(moved) : moved) <= Math.abs(clientX - from.x)) {
        stay();
        from = null;
        return;
      }
      held = true;
      if (!caught) seize();
      from.low = down;
    }
    event.preventDefault();
    trail = [...trail.filter(({ at }) => event.timeStamp - at <= STILL), { at: event.timeStamp, y: clientY }];
    const to = from.low + clientY - from.y;
    down = to < 0 ? -24 * (1 - Math.exp(to / 120)) : to;
    put(`0 ${down}px`);
    behind?.(down);
  };
  const end = ({ timeStamp }: TouchEvent) => {
    if (!held || !from) return stay();
    const last = trail.at(-1)!;
    const first = trail[0]!;
    const speed = last.at > first.at && timeStamp - last.at <= STILL ? (last.y - first.y) / (last.at - first.at) : 0;
    const goes = down > 0 && speed > -0.1 && down + speed * GOES_ON > Math.min(FAR, card.offsetHeight / 2);
    // It comes back if it asked something first, or is not to go.
    letGo(goes, speed);
    if (goes) closePages();
  };
  card.addEventListener("touchstart", start, { passive: true });
  card.addEventListener("touchmove", move, { passive: false });
  card.addEventListener("touchend", end);
  card.addEventListener("touchcancel", stay);
  return () => {
    card.removeEventListener("touchstart", start);
    card.removeEventListener("touchmove", move);
    card.removeEventListener("touchend", end);
    card.removeEventListener("touchcancel", stay);
  };
}

/** How long the one that comes waits for the one that goes. */
const AFTER = 90;

/**
 * A popup is put down with `transition: none`, and that comes off as it is let up, both before a frame of it down: it is up at once, after the one
 * it takes the place of has gone. It is sent up from there itself, so the two moves are asked for together, before whatever this card still draws.
 */
function comeUp(card: HTMLElement) {
  if (!card.hasAttribute("data-starting-style") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const spring = getComputedStyle(document.documentElement).getPropertyValue("--spring").trim() || "ease-out";
  moves(SPRING + AFTER);
  card.animate([{ translate: "0 100%" }, { translate: "0 0" }], { duration: SPRING, easing: spring, delay: AFTER, fill: "backwards" });
}

/**
 * What is in a card is about to give its place to something else, which on a phone is another card. Called before any of it changes, its title too
 * (Turns.tsx): the answer, called once that is there, sends the old one down, a copy, as the new one comes up. `back`: it is come back to, so it was under this one.
 */
export function switchCard(card: HTMLElement, back: boolean): () => void {
  const scrolled = [card, ...card.querySelectorAll("*")].map((one) => one.scrollTop);
  const copy = card.cloneNode(true) as HTMLElement;
  return () => {
    const root = card.parentElement;
    if (!card.isConnected || !root) return;
    enter({ root, card, popup: root.dataset.drawer === "popup" });
    root.querySelectorAll(":scope > [data-copy]").forEach((older) => older.remove());
    copy.inert = true;
    copy.ariaHidden = "true";
    copy.dataset.copy = back ? "over" : "under";
    copy.setAttribute("data-ending-style", "");
    root.append(copy);
    [copy, ...copy.querySelectorAll("*")].forEach((one, at) => scrolled[at] && (one.scrollTop = scrolled[at]));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [there, away] = still ? [{ opacity: 1 }, { opacity: 0 }] : [{ translate: "0 0" }, { translate: "0 100%" }];
    const move = { duration: still ? 160 : SPRING, easing: getComputedStyle(root).getPropertyValue("--spring").trim() || "ease-out" };
    moves(move.duration + AFTER);
    card.animate([away, there], { ...move, delay: still ? 0 : AFTER, fill: "backwards" });
    void copy
      .animate([there, away], { ...move, fill: "forwards" })
      .finished.catch(() => {})
      .then(() => copy.remove());
  };
}

/** A popup or a dialog that is a drawer, while it is there. */
export function hold(drawer: Drawer): () => void {
  const { root, card, popup } = drawer;
  // The one it takes the place of may be leaving already.
  if (drawers.some((one) => one.root !== root)) root.setAttribute("data-turned", "");
  drawers.push(drawer);
  root.setAttribute("data-drawer", popup ? "popup" : "dialog");
  if (popup && live().length > 1) root.setAttribute("data-within", "");
  dim();
  (closing ??= new MutationObserver(turned)).observe(root, { attributeFilter: ["data-open"], attributeOldValue: true });
  settle();
  // The one under it was just sent down. Its move starts now, with this one, and not after what this card still has to draw.
  const before = live().at(-2);
  if (before) void before.card.offsetHeight;
  if (popup) comeUp(card);
  enter(drawer);
  const stop = followFinger(card);
  // Around it there is only what is dimmed. The finger that held a row for its menu lets go over it: that is no press on it.
  let pressed = false;
  // By where the finger is, and not by what the browser says is under it: it looks for the nearest thing to press, and that is the card's head.
  const press = ({ clientY }: PointerEvent) => void (pressed = clientY < card.getBoundingClientRect().top);
  const out = (event: Event) => {
    if (!pressed) return;
    pressed = false;
    event.stopPropagation();
    closePages();
  };
  if (popup) {
    root.addEventListener("pointerdown", press, true);
    root.addEventListener("click", out, true);
  }
  watchers.forEach((came) => came());
  return () => {
    stop();
    taken = false;
    root.removeEventListener("pointerdown", press, true);
    root.removeEventListener("click", out, true);
    drawers.splice(drawers.indexOf(drawer), 1);
    settleSoon();
  };
}
