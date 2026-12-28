import type { KeyboardEvent, MouseEvent } from "react";
import { create } from "zustand";
import { NONE, pick, type Picked } from "../lib/picked";

/** What is chosen in each list that lets several be: by the list's own word, and there by each one's key. */
export const usePicked = create<Record<string, Picked>>()(() => ({}));

export const isPicked = (state: Record<string, Picked>, list: string, key: string): boolean => state[list]?.on.has(key) ?? false;

/** Those that are chosen and still listed, in their order. */
export const pickedIn = (list: string, keys: readonly string[]): string[] => keys.filter((key) => isPicked(usePicked.getState(), list, key));

const set = (list: string, picked: Picked) => usePicked.setState({ [list]: picked });

/** Chooses none. Whether there were some. */
export function unpick(list: string): boolean {
  if (!usePicked.getState()[list]?.on.size) return false;
  set(list, NONE);
  return true;
}

/** Those a drag takes from one of them: all that are chosen when it is one, or that one alone, and then none is. */
export function takeFrom(list: string, keys: readonly string[], key: string): string[] {
  if (isPicked(usePicked.getState(), list, key)) return pickedIn(list, keys);
  return [key];
}

/** A press with ⌘ or ⇧ chooses, and is taken from what it would open: on the `onClickCapture` of each. Any other leaves none chosen, and goes on. Whether it chose. */
export function pressToPick(event: MouseEvent, list: string, keys: readonly string[], key: string): boolean {
  const how = { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey };
  if (!how.toggle && !how.range) {
    unpick(list);
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  set(list, pick(keys, usePicked.getState()[list] ?? NONE, key, how));
  return true;
}

/** The keys that choose: ⌘A all, Escape none, and ⇧ with an arrow, once the keys went `to` the next one, all up to it. Whether it was one of them. */
export function keyToPick(event: KeyboardEvent, list: string, keys: readonly string[], move: { from: string | null; to: string | null }): boolean {
  const mod = event.metaKey || event.ctrlKey;
  if (event.key === "Escape") {
    if (!unpick(list)) return false;
  } else if (mod && !event.altKey && event.key.toLowerCase() === "a") set(list, { on: new Set(keys), from: keys[0] ?? null });
  else if (event.shiftKey && !mod && !event.altKey && move.to !== null) {
    const held = usePicked.getState()[list] ?? NONE;
    set(list, pick(keys, held.on.size > 0 ? held : { on: held.on, from: move.from }, move.to, { range: true }));
  } else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}
