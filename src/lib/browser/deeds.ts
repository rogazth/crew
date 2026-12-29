import { seenInLine } from "../seen";
import type { AgentDeed } from "./bridge";

export type Deed = { does: AgentDeed; what: string | null };

/** By itself, and before the name of what it is done to. */
const WORDS: Record<AgentDeed, readonly [string, string?]> = {
  read: ["Reading"],
  look: ["Taking a screenshot"],
  wait: ["Waiting"],
  click: ["Clicking", "Clicking"],
  point: ["Pointing", "Pointing at"],
  type: ["Typing", "Typing in"],
  key: ["Pressing a key", "Pressing"],
  scroll: ["Scrolling"],
  choose: ["Choosing", "Choosing in"],
  attach: ["Adding files", "Adding files to"],
  script: ["Running a script"],
  go: ["Opening a page"],
  back: ["Going back"],
  forward: ["Going forward"],
  reload: ["Reloading"],
};
const LONGEST = 32;
/** What looks like the end of a quote: with one in its name, a page could seem to say the rest as the app. */
const QUOTES = /["“”„‟«»″‶＂〝〞〟❝❞]|['‘’‛′]{2,}/g;
const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** What an agent does, in a few words. A name is the page's to choose, so it is quoted, with no such quotes of its own, cut short, and none of it is hidden. */
export function deedWords({ does, what }: Deed): string {
  const [alone, before] = WORDS[does];
  const name = before && what ? seenInLine(what.replace(/\s+/g, " ").replace(QUOTES, "’").trim()) : "";
  if (!name) return alone;
  const letters = [...LETTERS.segment(name)];
  const short = letters.length > LONGEST ? `${letters.slice(0, LONGEST - 1).map(({ segment }) => segment).join("").trimEnd()}…` : name;
  return does === "key" ? `${before} ${short.replace(/(?<=[a-z])(?=[A-Z])/g, " ")}` : `${before} “${short}”`;
}
