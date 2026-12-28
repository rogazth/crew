import { create } from "zustand";
import { COMMAND_KEYS, type CommandId } from "../lib/commandKeys";
import { sameChord, type ChordSpec } from "../lib/keymap";
import { IS_MAC } from "../lib/platform";
import { sayDone } from "./undo";

export type KeyChoices = Readonly<Partial<Record<CommandId, readonly ChordSpec[]>>>;

const ids = Object.keys(COMMAND_KEYS) as CommandId[];
const has = (keys: readonly ChordSpec[], chord: ChordSpec) => keys.some((one) => sameChord(one, chord, IS_MAC));
const without = (choices: KeyChoices, id: CommandId): KeyChoices => Object.fromEntries(Object.entries(choices).filter(([one]) => one !== id));

export const keysOf = (choices: KeyChoices, id: CommandId): readonly ChordSpec[] => choices[id] ?? COMMAND_KEYS[id];
/** Whose those keys are, if any other's. */
export const ownerOf = (choices: KeyChoices, chord: ChordSpec, but: CommandId) => ids.find((id) => id !== but && has(keysOf(choices, id), chord)) ?? null;

/** That command has that chord and no other, and whoever had it goes without. */
export function give(choices: KeyChoices, id: CommandId, chord: ChordSpec): KeyChoices {
  const owner = ownerOf(choices, chord, id);
  const rest = owner ? { ...choices, [owner]: keysOf(choices, owner).filter((one) => !sameChord(one, chord, IS_MAC)) } : choices;
  const [came, ...more] = COMMAND_KEYS[id] as readonly ChordSpec[];
  return came && more.length === 0 && sameChord(came, chord, IS_MAC) ? without(rest, id) : { ...rest, [id]: [chord] };
}

/** It has the keys it came with. Who had taken them goes back to its own too. */
export function putBack(choices: KeyChoices, id: CommandId): KeyChoices {
  let next = without(choices, id);
  for (const chord of COMMAND_KEYS[id]) {
    const owner = ownerOf(next, chord, id);
    if (owner) next = putBack(next, owner);
  }
  return next;
}

/** Acted out: the keys the person chose for what the app does. This window has them until it is loaded again, and what answers the keys (shell/shortcuts.ts) hears nothing of them. */
export const useKeyChoices = create<{ choices: KeyChoices }>()(() => ({ choices: {} }));
export const giveKeys = (id: CommandId, chord: ChordSpec) => useKeyChoices.setState(({ choices }) => ({ choices: give(choices, id, chord) }));
export const putKeysBack = (id: CommandId) => useKeyChoices.setState(({ choices }) => ({ choices: putBack(choices, id) }));

export function putAllBack() {
  const { choices } = useKeyChoices.getState();
  useKeyChoices.setState({ choices: {} });
  sayDone("shortcuts", { title: "Shortcuts reset" }, async () => useKeyChoices.setState({ choices }));
}
