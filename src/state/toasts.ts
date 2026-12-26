import { create } from "zustand";
import { isInFront, onFront } from "./front";

/** Whose news it is, for its picture. */
export type ToastLead = { bot: string } | { provider: string } | "service";

export type Toast = {
  id: string;
  title: string;
  /** What happened, in one line. */
  text?: string | undefined;
  lead?: ToastLead | undefined;
  /** What it is about, as one word. A later one of the same takes its place. */
  about?: string | undefined;
  /** It failed. */
  failed?: boolean | undefined;
  /** It waits for the person, or failed: it stays longer, and none that comes after makes it go. */
  waits?: boolean | undefined;
  /** What a press on it does. */
  open?: (() => void) | undefined;
  /** The one thing to do about it, such as Undo. */
  action?: { label: string; run: () => void } | undefined;
};

/** Those that are up, the newest first. `apart`: the person is on them, and sees each whole. */
export const useToasts = create<{ list: readonly Toast[]; apart: boolean }>()(() => ({ list: [], apart: false }));

const STAYS_MS = { waits: 8000, rest: 5000 };
/** Those in view and two behind them. */
const HELD = 5;
/** One that is left alone just as its time ends does not go under the eyes. */
const LEAST_MS = 1000;
/** A pointer that goes from one to the next leaves both for a moment: what is between them is of the page under them. */
const LEAVES_MS = 250;

type Clock = { waits: boolean; left: number; since: number; timer: ReturnType<typeof setTimeout> | undefined };
const clocks = new Map<string, Clock>();
let leaving: ReturnType<typeof setTimeout> | undefined;
let serial = 0;

/** The one that is read now, as whoever draws them says; undefined while nobody does. */
let front: string | undefined;
/** One that waits for the person counts only while it is the one read: the rest are under it, or still to come. */
const runs = (id: string, clock: Clock) => !useToasts.getState().apart && isInFront() && (!clock.waits || front === undefined || front === id);
/** A dialog lies over them, dimmed: nobody can press one. */
const covered = () => document.querySelector("[aria-modal=true][data-open]") !== null;

function wind(id: string, clock: Clock) {
  clearTimeout(clock.timer);
  clock.timer = undefined;
  if (!runs(id, clock)) return;
  clock.since = Date.now();
  clock.timer = setTimeout(() => {
    if (!covered()) return closeToast(id);
    clock.left = LEAST_MS;
    wind(id, clock);
  }, clock.left);
}

/** Their time stops while the window is not in front, or the person is on them. */
function windAll() {
  for (const [id, clock] of clocks) {
    const now = runs(id, clock);
    if (clock.timer !== undefined && !now) clock.left = Math.max(LEAST_MS, clock.left - (Date.now() - clock.since));
    if ((clock.timer !== undefined) !== now) wind(id, clock);
  }
}

export function readingToast(id: string | undefined) {
  front = id;
  windAll();
}

/** The pointer is over them, or the focus in them; or it no longer is. */
export function holdToasts(is: boolean) {
  clearTimeout(leaving);
  const set = () => {
    useToasts.setState({ apart: is });
    windAll();
  };
  if (is) set();
  else leaving = setTimeout(set, LEAVES_MS);
}

/** What goes for one more to come: the oldest of those that wait for nobody. */
function crowded(list: readonly Toast[]): Toast | undefined {
  return list.length > HELD ? list.slice(1).findLast((toast) => !toast.waits) : undefined;
}

/** Shows one, in the window. Its id, to change it or close it. */
export function showToast(toast: Omit<Toast, "id">): string {
  start();
  if (toast.about) closeAbout(toast.about);
  const id = `toast-${++serial}`;
  const clock: Clock = { waits: toast.waits === true, left: toast.waits ? STAYS_MS.waits : STAYS_MS.rest, since: 0, timer: undefined };
  clocks.set(id, clock);
  wind(id, clock);
  useToasts.setState(({ list }) => ({ list: [{ ...toast, id }, ...list] }));
  const goes = crowded(useToasts.getState().list);
  if (goes) closeToast(goes.id);
  return id;
}

/** Says something else in one that is up, and gives it its time again. False when it is not. */
export function changeToast(id: string, change: Partial<Omit<Toast, "id">>): boolean {
  const clock = clocks.get(id);
  if (!clock) return false;
  useToasts.setState(({ list }) => ({ list: list.map((toast) => (toast.id === id ? { ...toast, ...change } : toast)) }));
  clock.left = STAYS_MS.rest;
  wind(id, clock);
  return true;
}

export function closeToast(id: string) {
  const clock = clocks.get(id);
  if (!clock) return;
  clearTimeout(clock.timer);
  clocks.delete(id);
  useToasts.setState(({ list }) => ({ list: list.filter((toast) => toast.id !== id) }));
}

export function closeAbout(about: string) {
  for (const toast of useToasts.getState().list) if (toast.about === about) closeToast(toast.id);
}

let started = false;
function start() {
  if (started) return;
  started = true;
  onFront(windAll);
}
