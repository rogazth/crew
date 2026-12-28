import type { Block } from "./blocks";
import { describedAs, howLong, nameOf, stepAmong, stepFailed, stepKind, stepText, type StepKind } from "./steps";

/** What a step is drawn with: the file by its kind, the app by its logo, and the rest by what they are. */
export type Mark = { of: "file" | "app"; name: string } | { of: StepKind };

export type Phrase = {
  text: string;
  /** What it ended failing at, after the rest. */
  bad: string;
  marks: Mark[];
};

/** A step of a chapter. A file is one however many times it was gone to. */
export type Item = {
  id: string;
  steps: string[];
  text: string;
  /** The file it is, to be drawn. */
  file: string;
  /** What changed in it. Null when any of it is not known. */
  lines: { added: number; removed: number } | null;
  ms: number;
  stopped: boolean;
  failed: boolean;
};
/** All that was done of one kind. */
export type Chapter = { id: string; text: string; mark: Mark; items: Item[] };

/** What a phrase tells first: what changed something. What comes from `LOOKS` on only read, and is told when there was nothing else. */
const ORDER: StepKind[] = ["edit", "tests", "commit", "push", "install", "build", "app", "browser", "command", "tool", "plan", "read", "search", "web", "page", "ready"];
const LOOKS = ORDER.indexOf("plan");
/** How many things a phrase tells, and how many it draws. */
const TOLD = 3;
const DRAWN = 4;
/** How long the agent's own words for a command may be in a phrase. Longer ones are told by its line. */
const BRIEF = 40;

const isTool = (step: Block) => step.tool !== undefined || step.approval !== undefined;
const isPending = (step: Block) => step.tool?.status === "pending";
const isStopped = (step: Block) => step.tool?.status === "interrupted";

/** What is worth telling: not what never ended, nor a thought with no words. */
const doneOf = (steps: readonly Block[]) => steps.filter((step) => !isPending(step) && (step.role !== "reasoning" || step.text.trim() !== ""));

const markOf = (step: Block): Mark => {
  const kind = stepKind(step);
  if (kind === "read" || kind === "edit") return { of: "file", name: nameOf(step) };
  return kind === "app" ? { of: "app", name: nameOf(step) } : { of: kind };
};

/** What it is on. Of several calls written at once the first is the one that runs: the others wait for it, or to be allowed. */
export function nowDoing(steps: readonly Block[]): Phrase {
  const step = steps.find(isPending) ?? steps.at(-1)!;
  return { text: stepText(step, true), bad: "", marks: [markOf(step)] };
}

const listed = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const apart = (steps: readonly Block[], by: (step: Block) => string) => new Set(steps.map(by)).size;
const pathOf = ({ tool }: Block) => (tool?.detail?.kind === "file" || tool?.detail?.kind === "edit" ? tool.detail.path : "");
const urlOf = ({ tool }: Block) => (tool?.detail?.kind === "fetch" ? tool.detail.url : "");

/** What went wrong with a step, in a sentence. */
function failure(step: Block): string {
  switch (stepKind(step)) {
    case "edit":
      return `Could not edit ${nameOf(step)}`;
    case "read":
      return `Could not read ${nameOf(step)}`;
    case "page":
      return `Could not open ${nameOf(step)}`;
    case "app":
      return `${nameOf(step)} failed`;
    case "search":
    case "web":
      return "The search failed";
    case "browser":
      return "The browser failed";
    case "tool":
    case "plan":
    case "ready":
      return `${stepText(step)} failed`;
    case "command":
      return "The command failed";
    default:
      return `The ${stepKind(step)} failed`;
  }
}

const isBrief = (step: Block) => describedAs(step) !== "" && describedAs(step).length <= BRIEF;

/** What steps of one kind did. `alone`: nothing else is told with it. */
function didOf(kind: StepKind, all: readonly Block[], alone: boolean): string {
  // A file that could not be read or changed was not.
  const steps = kind === "edit" || kind === "read" || kind === "page" ? all.filter((step) => !stepFailed(step)) : all;
  const first = steps[0];
  if (!first) return failure(all.at(-1)!);
  const count = kind === "edit" || kind === "read" ? apart(steps, pathOf) : kind === "page" ? apart(steps, urlOf) : steps.length;
  const times = (text: string) => (count > 1 ? `${text} ${count} times` : text);
  switch (kind) {
    case "edit":
      return count > 1 ? `Edited ${count} files` : stepText(first);
    case "read":
      return count > 1 ? `Read ${count} files` : stepText(first);
    case "page":
      return count > 1 ? `Looked at ${count} pages` : stepText(first);
    case "command":
      return count > 1 ? `Ran ${count} commands` : alone && isBrief(first) ? stepText(first) : "Ran a command";
    case "tool":
      return count > 1 ? `Used ${count} tools` : alone ? stepText(first) : "Used a tool";
    case "web":
      return count > 1 || !alone ? times("Searched the web") : stepText(first);
    case "note":
      return count > 1 ? `Wrote ${count} notes` : alone ? stepText(first) : "Wrote a note";
    case "plan":
    case "ready":
      return stepText(steps.at(-1)!);
    default:
      return times(stepText(first));
  }
}

/** The step the work ended failing at, if it did. One that failed and was put right is told only by its own line. */
function endedAt(steps: readonly Block[]): Block | null {
  const tools = steps.filter(isTool);
  const last = tools.at(-1);
  if (!last) return null;
  const tested = tools.findLast((step) => stepKind(step) === "tests");
  if (tested && stepFailed(tested)) return tested;
  if (!stepFailed(last)) return null;
  // Not finding something is no failure of a work that did other things.
  return ORDER.indexOf(stepKind(last)) < LOOKS || tools.every(stepFailed) ? last : null;
}

/** What several steps were, in a line. `ended`: nothing was done after them, so how they went is how it went. */
export function summedUp(all: readonly Block[], ms: number | null, ended: boolean): Phrase {
  const done = doneOf(all);
  const tools = done.filter((step) => isTool(step) && !isStopped(step));
  const last = all.findLast(isTool);
  const stopped = last && isStopped(last) ? last : undefined;
  // It waits to be allowed.
  if (tools.length === 0 && last && isPending(last)) return nowDoing(all);
  const failed = ended && !stopped ? endedAt(tools) : null;
  if (tools.length === 0 && !stopped) {
    const long = ms === null || done.length < 2 ? "" : ` for ${howLong(ms)}`;
    return { text: `${done.some((step) => step.role !== "reasoning") ? "Worked" : "Thought"}${long}`, bad: "", marks: [] };
  }

  const groups = new Map<StepKind, Block[]>();
  for (const step of tools) {
    const kind = stepKind(step);
    groups.set(kind, [...(groups.get(kind) ?? []), step]);
  }
  const several = failed !== null && stepKind(failed) === "command" && groups.get("command")!.length > 1;
  // Getting ready to do something is told when it did nothing else.
  if (groups.size > 1) groups.delete("ready");
  const has = ORDER.filter((kind) => groups.has(kind));
  const acts = has.filter((kind) => ORDER.indexOf(kind) < LOOKS);
  const described = failed !== null && acts.length === 1 && stepKind(failed) === "command" && isBrief(failed);
  const tells = (acts.length > 0 ? acts : has).filter((kind) => {
    const steps = groups.get(kind)!;
    // What failed is told after, and what came to nothing is not told at all.
    if (failed && kind === stepKind(failed) && kind !== "edit" && !several && !described) return false;
    return !((kind === "edit" || kind === "read" || kind === "page") && steps.every(stepFailed));
  });
  const told = tells.slice(0, TOLD);
  const said = told.map((kind) => {
    const steps = groups.get(kind)!;
    if (kind === "app") {
      const names = [...new Set(steps.map(nameOf))];
      return names.length > 2 ? `Used ${names.length} apps` : `Used ${names.join(" and ")}`;
    }
    // How many times is told of what only looked: of the rest, that it was done.
    return ORDER.indexOf(kind) < LOOKS && !["edit", "command", "tool"].includes(kind) ? stepText(steps[0]!) : didOf(kind, steps, told.length === 1);
  });

  let text = listed(said.map((part, at) => (at === 0 ? part : lower(part))));
  if (stopped) text = `${text && `${text}. `}Stopped while ${lower(stepText(stopped, true))}`;
  const bad = failed ? (several ? "The last one failed" : failure(failed)) : "";
  if (!text && !bad) text = failure(tools.at(-1)!);
  const drawn = [...told.map((kind) => groups.get(kind)!), ...(failed ? [[failed]] : []), ...(stopped ? [[stopped]] : [])];
  return { text, bad, marks: marksOf(drawn.length > 0 ? drawn : [[tools.at(-1)!]]) };
}

/** What the things told are drawn with. Each has one, and what is left goes to those that went to several files or apps. */
function marksOf(groups: Block[][]): Mark[] {
  const kindOf = (mark: Mark) => ("name" in mark ? (mark.of === "file" ? /[^.]*$/.exec(mark.name)![0] : mark.name) : isRun(mark.of) ? "run" : mark.of);
  const seen = new Set<string>();
  const each = groups.map((steps) =>
    steps.map(markOf).filter((mark) => {
      const kind = kindOf(mark);
      return !seen.has(kind) && seen.add(kind);
    }),
  );
  let left = DRAWN - each.filter((marks) => marks.length > 0).length;
  return each.flatMap((marks) => {
    const more = Math.min(left, Math.max(0, marks.length - 1));
    left -= more;
    return marks.slice(0, 1 + more);
  });
}

/** What runs in a terminal, whatever it is known for. */
export const isRun = (kind: Mark["of"]): boolean => ["command", "tests", "install", "build", "commit", "push"].includes(kind);

function itemOf(steps: Block[]): Item {
  const first = steps[0]!;
  const file = pathOf(first) && nameOf(first);
  const changes = steps.filter((step) => !stepFailed(step)).map((step) => (step.tool?.detail?.kind === "edit" ? step.tool.detail : null));
  let lines: Item["lines"] = changes.length > 0 ? { added: 0, removed: 0 } : null;
  for (const change of changes) lines = lines && change?.added !== undefined && change.removed !== undefined ? { added: lines.added + change.added, removed: lines.removed + change.removed } : null;
  return { id: first.id, steps: steps.map(({ id }) => id), text: stepAmong(first), file, lines, ms: steps.reduce((all, step) => all + (step.tool?.durationMs ?? 0), 0), stopped: steps.some(isStopped), failed: steps.every(stepFailed) };
}

/** What was done, by kinds, in the order each began. */
export function chaptersOf(all: readonly Block[]): Chapter[] {
  const groups = new Map<string, Block[]>();
  for (const step of all.filter((step) => step.role !== "reasoning" || step.text.trim() !== "")) {
    const kind = stepKind(step);
    const key = kind === "app" ? `app ${nameOf(step)}` : kind;
    const group = groups.get(key);
    if (group) group.push(step);
    else groups.set(key, [step]);
  }
  return [...groups].map(([id, steps]) => {
    const files = new Map<string, Block[]>();
    for (const step of steps) {
      const key = pathOf(step) || step.id;
      const same = files.get(key);
      if (same) same.push(step);
      else files.set(key, [step]);
    }
    const going = steps.every((step) => isPending(step) || isStopped(step));
    return { id, text: going || steps.length === 1 && !stepFailed(steps[0]!) ? stepText(steps[0]!, going) : didOf(stepKind(steps[0]!), steps, true), mark: markOf(steps[0]!), items: [...files.values()].map(itemOf) };
  });
}

/** Makes something of some of a chat's blocks: again only when one of them is another, and the same one while it says the same. */
export function madeOf<T>(ids: readonly string[], make: (blocks: Block[]) => T): (chat: { blocks: ReadonlyMap<string, Block> }) => T {
  let held: { from: Block[]; words: string; made: T } | null = null;
  return ({ blocks }) => {
    const from = ids.flatMap((id) => blocks.get(id) ?? []);
    if (held && from.length === held.from.length && from.every((block, at) => block === held!.from[at])) return held.made;
    const made = make(from);
    const words = JSON.stringify(made);
    held = { from, words, made: held?.words === words ? held.made : made };
    return held.made;
  };
}
