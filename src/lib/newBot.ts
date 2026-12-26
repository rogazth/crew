import { dealSeeds } from "./botAvatar";

/** How many faces there are to choose from at a time. */
const HAND = 6;

/** Some faces, by what draws each. The first one is the one it has. */
export function dealHand(): { face: string; hand: string[] } {
  const hand = dealSeeds(HAND);
  return { face: hand[0]!, hand };
}

/** Others in the place of those that were not chosen. The chosen one stays where it is. */
export const dealAgain = (hand: readonly string[], face: string): string[] => {
  const fresh = dealSeeds(hand.length);
  return hand.map((held, at) => (held === face ? held : fresh[at]!));
};

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether one of those has the name already: two that differ only in capitals would be taken for the same one. */
export const isTaken = (name: string, names: readonly string[]): boolean => plain(name) !== "" && names.some((other) => plain(other) === plain(name));

/** Some of what a bot can do, for whoever does not know where to start: an example each, to be changed. */
export const STARTS = [
  { name: "Mail", does: "Reads my mail every morning and tells me what needs an answer. Writes a first draft of each reply." },
  { name: "Meetings", does: "Before each meeting, tells me who is coming, what we agreed last time and what I should ask." },
  { name: "Research", does: "Looks into what I ask, compares what it finds and gives me a short answer with its sources." },
  { name: "Numbers", does: "Every Friday, goes over the week’s sales and expenses. Tells me what changed and what looks odd." },
  { name: "Writing", does: "Turns my notes into clear text. Keeps my tone and tells me what is missing." },
] as const;

/** An example takes the place of another as it was, and goes after the person's own words. */
export function withStart(does: string, example: string): string {
  const own = does.trim();
  return own === "" || STARTS.some((start) => start.does === own) ? example : `${own}\n${example}`;
}
