import { useId, useLayoutEffect, useSyncExternalStore } from "react";

/**
 * Which faces are drawn as they move, at whatever pace the screen has, and which show pictures that were drawn before (bloubFilms.ts). It is told
 * by how long this device takes to draw one: no name of a graphics card says that.
 */

/** Of a frame, what all of them may take together. One lasts 8.3 ms at 120 a second, and what else is in the window needs it. */
const SHARE_MS = 2;
/** However quick it is. */
const MOST = 6;
/** Without a graphics card one takes from 1.7 to 4.4 ms, which is close to what is left for all. */
const LEAST = 2;
/** Pictures it is told by. The slowest does not count: something else may have been going on. */
const TELLS = 6;

const taken: number[] = [];
let room = 0;

export const isMeasured = () => taken.length >= TELLS;

/** Some faces can be drawn as they move. */
export const isQuick = () => room > 0;

/** One picture took this long to draw. */
export function tellCost(ms: number) {
  if (isMeasured()) return;
  taken.push(ms);
  if (!isMeasured()) return;
  room = roomFor(taken);
  if (room > 0) say();
}

/** How many can be drawn as they move, by what some pictures took. A device where just one could is taken for a slow one. */
export function roomFor(taken: readonly number[]): number {
  const many = Math.floor(SHARE_MS / costOf(taken));
  return many < LEAST ? 0 : Math.min(MOST, many);
}

/** Milliseconds one takes here, once it is measured. */
export const costs = () => costOf(taken);

/** The slowest but one: to take a slow device for a quick one costs far more than the other way. */
const costOf = (taken: readonly number[]): number => Math.max([...taken].sort((a, b) => b - a)[1]!, 0.05);

/** Those that would, by their id, the large ones first: they are what is being looked at. */
const large = new Set<string>();
const small = new Set<string>();
let chosen: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function say() {
  chosen = new Set([...large, ...small].slice(0, room));
  for (const listener of listeners) listener();
}

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether this one is drawn as it moves. */
export function useLive(would: boolean, big: boolean): boolean {
  const id = useId();
  useLayoutEffect(() => {
    if (!would) return;
    const mine = big ? large : small;
    mine.add(id);
    if (room > 0) say();
    return () => {
      mine.delete(id);
      if (room > 0) say();
    };
  }, [id, would, big]);
  return useSyncExternalStore(listen, () => would && chosen.has(id));
}

/** This device can't, whatever it took. */
export function noLive() {
  if (!room) return;
  room = 0;
  say();
}
