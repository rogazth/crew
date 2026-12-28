import { answersOf, changeView } from "./asks";
import type { AskView } from "./askView";
import type { Answers, Block } from "./blocks";
import { permissionView } from "./permission";
import { seenInLine } from "./seen";

/** One of the answers, as a button. */
export type QuickAnswer = { word: string; about?: string | undefined; reply: { decision: "allow" | "deny" } | { answers: Answers } | { apply: boolean } };

/**
 * What an agent asks, in two lines. `answers`: a press answers it, since those lines are all there is to read. None when there is more: that is
 * read in its chat.
 */
export type QuickAsk = { title: string; detail: string | null; /** It is as it would be typed. */ code: boolean; answers: QuickAnswer[] };

/** More letters than this are no buttons at the end of a line. */
const LETTERS = 28;
const CHOICES = 3;

/** All that a view says besides its title, in one line. Undefined when it takes more. */
function detailOf({ body, facts, line }: AskView): string | null | undefined {
  const [part, ...parts] = body;
  const [fact, ...others] = facts;
  if (parts.length > 0 || others.length > 0 || (part && fact) || part?.old) return undefined;
  const text = (part?.text ?? (fact && `${fact.name}: ${fact.value}`) ?? "").trim();
  return text.includes("\n") ? undefined : text ? seenInLine(text) : (line ?? null);
}

const ofView = (view: AskView, answers: QuickAnswer[]): QuickAsk => {
  const detail = detailOf(view);
  return { title: view.title, detail: detail ?? view.line ?? null, code: view.kind === "command" && Boolean(detail), answers: detail === undefined ? [] : answers };
};

export function quickAsk(block: Block): QuickAsk | null {
  const { approval, question, confirm } = block;
  if (approval)
    return ofView(permissionView(block), [
      { word: "Deny", reply: { decision: "deny" } },
      { word: "Allow", reply: { decision: "allow" } },
    ]);
  if (confirm) {
    const view = changeView(confirm);
    const answers = [
      { word: view.keep, reply: { apply: false } },
      { word: view.make, reply: { apply: true } },
    ];
    return ofView(view, confirm.image ? [] : answers);
  }
  const [first, ...more] = question?.questions ?? [];
  if (!first) return null;
  const { options, multiSelect } = first;
  const short = options.length > 0 && options.length <= CHOICES && options.reduce((sum, { label }) => sum + label.length, 0) <= LETTERS;
  const answers = options.map(({ label, description }): QuickAnswer => ({ word: seenInLine(label), about: description, reply: { answers: answersOf([first], [{ picked: [label], other: "" }]) } }));
  return { title: seenInLine(first.question.trim()), detail: null, code: false, answers: more.length === 0 && !multiSelect && short ? answers : [] };
}
