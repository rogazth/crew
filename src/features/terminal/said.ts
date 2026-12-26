import { create } from "zustand";
import type { Unsent } from "../../lib/terminalTyped";
import type { AtMatch } from "./look";

/** What a terminal's page says over its screen, but for how its shell is (state/terminals.ts). */
export type Said = {
  /** The address under the pointer. */
  link: string | null;
  /** Lines that wait to be pasted: the program would run each as it lands. */
  paste: { text: string; lines: number; /** It has characters that show nothing, or turn the others around. */ hidden: boolean } | null;
  /** Files on their way to its machine, and the way to call them off. */
  bringing: { name: string; stop: () => void } | null;
  problem: string | null;
  /** What was typed and let go, as its connection was lost. */
  unsent: Unsent | null;
  /** A program put this many characters in the clipboard. */
  copied: number | null;
  /** The find bar, and how many times it was asked for. */
  find: { asked: number; query: string; found: AtMatch } | null;
};

const NOTHING: Said = { link: null, paste: null, bringing: null, problem: null, unsent: null, copied: null, find: null };

const useAll = create<Record<string, Said>>()(() => ({}));

export const useSaid = <Part>(id: string, part: (said: Said) => Part): Part => useAll((all) => part(all[id] ?? NOTHING));
export const saidOf = (id: string): Said => useAll.getState()[id] ?? NOTHING;
export const say = (id: string, what: Partial<Said>) => useAll.setState({ [id]: { ...saidOf(id), ...what } });
export const forgetSaid = (id: string) => useAll.setState(({ [id]: _, ...rest }) => rest, true);
