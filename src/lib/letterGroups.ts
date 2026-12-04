/**
 * In a chat, a run of letters is one line: "Gardener and Scout messaged each other", "Gardener messaged Scout and Tester".
 * Which rows join a run, and what the line says, live here so they can be checked apart from the rows.
 */
import type { Ev } from "./orchestrationEvents";
import type { Peer } from "../surfaces/chat/Beat";

/** What a row is to a run of letters: one of them, nothing at all (it draws nothing), or something that ends the run. */
export type Slot = "letter" | "blank" | "other";

/** From this many letters in a row, they fold into one line; a letter alone stays the row it is, which opens it. */
export const MIN_LETTERS = 2;

/**
 * The runs of letters among `slots`, each as the indexes of its letters. A `blank` row between two letters does not
 * end a run, since there is nothing to see between them; anything `other` does. A run shorter than `MIN_LETTERS` is no run.
 */
export function letterRuns(slots: readonly Slot[]): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length >= MIN_LETTERS) runs.push(run);
    run = [];
  };
  slots.forEach((slot, index) => {
    if (slot === "letter") run.push(index);
    else if (slot === "other") close();
  });
  close();
  return runs;
}

/** Which way a letter went, from the chat's bot: out is a message it wrote, in is one it got (a question and a brief too). */
const wentOut = (ev: Ev) => ev.act === "out";

export type Messaged =
  /** One other party, both ways: "{bot} and {X} messaged each other". */
  | { kind: "each"; others: [Peer] }
  /** One other party, the bot wrote to it: "{bot} messaged {X}". */
  | { kind: "sent"; others: [Peer] }
  /** One other party, it wrote to the bot: "{X} messaged {bot}". */
  | { kind: "got"; others: [Peer] }
  /**
   * Several other parties; `more` is how many `others` leaves out. Which way the letters went says the verb:
   * out "{bot} messaged {X}, {Y} and 2 others", in "{X}, {Y} and 2 others messaged {bot}", both "{bot} exchanged messages with {X}, {Y} and 2 others".
   */
  | { kind: "many"; others: Peer[]; more: number; way: "out" | "in" | "both" };

/** How many parties a line names before it counts the rest. */
const NAMED = 3;

/** What a run of letters says: who wrote to whom, the parties once each in the order they first appear. */
export function messagedBy(evs: readonly Ev[]): Messaged {
  const parties = new Map<string, { peer: Peer; out: boolean; in: boolean }>();
  for (const ev of evs) {
    const seen = parties.get(ev.agent) ?? { peer: ev.peer, out: false, in: false };
    if (wentOut(ev)) seen.out = true;
    else seen.in = true;
    parties.set(ev.agent, seen);
  }
  const all = [...parties.values()];
  if (all.length === 1) {
    const only = all[0]!;
    return { kind: only.out && only.in ? "each" : only.out ? "sent" : "got", others: [only.peer] };
  }
  const named = all.length <= NAMED ? all : all.slice(0, NAMED - 1);
  const out = all.some((party) => party.out);
  const got = all.some((party) => party.in);
  return { kind: "many", others: named.map((party) => party.peer), more: all.length - named.length, way: out && got ? "both" : out ? "out" : "in" };
}
