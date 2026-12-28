import { awaitsUser, type Block } from "../../../lib/blocks";
import { plainLine } from "../../../lib/plainText";
import type { SessionTurn } from "../../../lib/protocol";
import { callTitle, stepText } from "../../../lib/steps";
import type { Session } from "../../../lib/types";
import { isSubagent, lightOf } from "../../../state/arrange";

/** What a subagent that has not finished is at. */
export type At = "asks" | "stopped" | "working";
const FIRST: readonly At[] = ["asks", "stopped", "working"];

const atOf = (row: Session): At | null => {
  const light = lightOf(row);
  return light === "unread" ? null : light;
};

/** Whoever works for a chat now: first who wants the person, then who stopped, and then in the order they were started. */
export function teamOf(rows: Readonly<Record<string, Session>>, chat: string): string[] {
  return Object.values(rows)
    .flatMap((row) => {
      const at = row.parentId === chat && isSubagent(row) && atOf(row);
      return at ? [{ row, rank: FIRST.indexOf(at) }] : [];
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

/** "1 agent working", "5 working, 1 needs you": how many are at what. Never who: a name can be of any length. */
export function wordsOf(team: readonly At[]): Word[] {
  const many = (at: At) => team.filter((one) => one === at).length;
  const [asks, stopped, working] = [many("asks"), many("stopped"), many("working")];
  const parts: Word[][] = [];
  const say = (of: At, count: number, ...texts: string[]) => {
    if (count) parts.push([{ key: `${of} ${count}`, text: String(count), of }, ...texts.map((text, at) => ({ key: `${of} ${texts.length > 1 && at === 0 ? "who" : "at"}`, text, of }))]);
  };
  if (asks || stopped) say("working", working, "working");
  else say("working", working, working === 1 ? "agent" : "agents", "working");
  say("stopped", stopped, "stopped");
  say("asks", asks, asks === 1 ? "needs you" : "need you");
  return parts.flatMap((words, at) => (at === parts.length - 1 ? words : words.with(-1, { ...words.at(-1)!, text: `${words.at(-1)!.text},` })));
}

/** The step it is at. What it writes comes without its text. */
export function doingOf(turn: SessionTurn | null | undefined): string {
  const step = turn?.step as Block | undefined;
  if (!step) return "Working";
  return stepText(step, true) || (step.role === "assistant" ? "Writing" : "Working");
}

/** What it waits for, in a line. */
export function askLine(block: Block | null | undefined): string {
  if (!block) return "";
  if (block.question) return plainLine(block.question.questions[0]?.question ?? "");
  return awaitsUser(block) && block.approval ? callTitle(block.text, block.approval.name) : plainLine(block.text);
}
