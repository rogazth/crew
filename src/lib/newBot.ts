import { areAlike, areApart, BLOUB_SET } from "./bloubSet";
import { writeFace, type Face } from "./botFace";

/** How many faces there are to choose from at a time. */
export const HAND = 6;

const oneOf = <T>(all: readonly T[]): T | undefined => all[Math.floor(Math.random() * all.length)];

/** One more face than those in a hand, unlike all of them, and none that a bot has while there is another. */
function dealOne(hand: readonly Face[], had: readonly Face[]): Face {
  const apart = BLOUB_SET.filter((face) => hand.every((held) => areApart(face, held)));
  return oneOf(apart.filter((face) => !had.some((one) => areAlike(face, one)))) ?? oneOf(apart) ?? oneOf(BLOUB_SET)!;
}

/** Faces to choose from, after those that are kept. `had`: those of the bots there are. */
export function dealHand(had: readonly Face[], kept: readonly Face[] = []): Face[] {
  const hand = [...kept];
  while (hand.length < HAND) hand.push(dealOne(hand, had));
  return hand;
}

export const isSame = (one: Face, other: Face): boolean => writeFace(one) === writeFace(other);

/** Others in the place of those that were not chosen, none of them seen just now. The chosen one stays where it is. */
export function dealAgain(hand: readonly Face[], face: Face, had: readonly Face[]): Face[] {
  const [, ...fresh] = dealHand([...had, ...hand], [face]);
  return hand.map((held) => (isSame(held, face) ? held : fresh.shift()!));
}

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether one of those has the name already: two that differ only in capitals would be taken for the same one. */
export const isTaken = (name: string, names: readonly string[]): boolean => plain(name) !== "" && names.some((other) => plain(other) === plain(name));
