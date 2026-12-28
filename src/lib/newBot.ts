import { dealSeeds } from "./botAvatar";

/** How many faces there are to choose from at a time. */
export const HAND = 6;

/** Some faces, by what draws each. The first one is the one it has. */
export function dealHand(): { face: string; hand: string[] } {
  const hand = dealSeeds(HAND);
  return { face: hand[0]!, hand };
}

/** Others in the place of those that were not chosen. The chosen one stays where it is. */
export const dealAgain = (hand: readonly string[], face: string | null): string[] => {
  const fresh = dealSeeds(hand.length);
  return hand.map((held, at) => (held === face ? held : fresh[at]!));
};

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether one of those has the name already: two that differ only in capitals would be taken for the same one. */
export const isTaken = (name: string, names: readonly string[]): boolean => plain(name) !== "" && names.some((other) => plain(other) === plain(name));
