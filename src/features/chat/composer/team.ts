import type { Block } from "../../../lib/blocks";
import type { SessionTurn } from "../../../lib/protocol";
import { stepText } from "../../../lib/steps";
import type { Session } from "../../../lib/types";
import { isSubagent, lightOf, waits } from "../../../state/arrange";

/** What a subagent that has not finished is at. It waits for whoever started it, never for the person. */
export type At = "stopped" | "working" | "waiting";

const atOf = (row: Session): At | null => {
  if (waits(row)) return "waiting";
  const light = lightOf(row);
  return light === "stopped" || light === "working" ? light : null;
};

/** Whoever works for a chat now, in the order they were started, and last who stopped. */
export function teamOf(rows: Readonly<Record<string, Session>>, chat: string): string[] {
  return Object.values(rows)
    .flatMap((row) => {
      const at = row.parentId === chat && isSubagent(row) && atOf(row);
      return at ? [{ row, rank: at === "stopped" ? 1 : 0 }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.row.createdAt - b.row.createdAt || a.row.id.localeCompare(b.row.id))
    .map(({ row }) => row.id);
}

/**
 * The ones of a team the deck shows, in its order: the first of each provider, and then the next ones until there are `most`.
 * With more providers than that, one of each.
 */
export function shownOf(team: readonly string[], providerOf: (id: string) => string, most = 3): string[] {
  const seen = new Set<string>();
  const firsts = new Set(team.filter((id) => seen.size < seen.add(providerOf(id)).size));
  let spare = most - firsts.size;
  return team.filter((id) => firsts.has(id) || spare-- > 0);
}

export const isAt = (row: Session | undefined): At | null => (row ? atOf(row) : null);

/** A word of what the tray says of them. The same word keeps its key whatever is said around it, so it can go to its new place. */
export type Word = { key: string; text: string; of: At };

/**
 * "1 agent working", "5 working, 1 waiting": how many are at what. Never who: a name can be of any length.
 * One that stopped is said in the menu alone. With no other left, they are only counted.
 */
export function wordsOf(team: readonly At[]): Word[] {
  const many = (at: At) => team.filter((one) => one === at).length;
  const [waiting, working] = [many("waiting"), many("working")];
  const word = (of: At, key: string, text: string): Word => ({ key: `${of} ${key}`, text, of });
  if (waiting && working)
    return [word("working", `${working}`, `${working}`), word("working", "at", "working,"), word("waiting", `${waiting}`, `${waiting}`), word("waiting", "at", "waiting")];
  const of = waiting ? "waiting" : working ? "working" : "stopped";
  const count = waiting || working || team.length;
  const said = [word(of, `${count}`, `${count}`), word(of, "who", count === 1 ? "agent" : "agents")];
  return of === "stopped" ? said : [...said, word(of, "at", of)];
}

/** The step it is at. What it writes comes without its text. */
export function doingOf(turn: SessionTurn | null | undefined): string {
  const step = turn?.step as Block | undefined;
  if (!step) return "Working";
  return stepText(step, true) || (step.role === "assistant" ? "Writing" : "Working");
}
