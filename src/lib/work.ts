import type { Block } from "./blocks";
import { nameOf, stepDetail, stepFailed, stepKind, stepText, type StepKind } from "./steps";

/** What a step is drawn with: the file by its kind, the app by its logo, and the rest by what they are. */
export type Mark = { of: "file" | "app"; name: string } | { of: StepKind };

/** A step as it is told, wherever it is: what it was, and what there was to it. */
export type Told = { mark: Mark; title: string; detail: string; state: "now" | "done" | "failed" | "stopped" };

/** A step in the time all of them took: how long it was, and how long those before it were. Null when nobody knows, or it is not over. */
export type Span = { id: string; ms: number | null; from: number };

const isPending = (step: Block) => step.tool?.status === "pending";
/** A thought with no words tells nothing. */
const isTold = (step: Block) => step.role !== "reasoning" || step.text.trim() !== "";

/** What runs in a terminal, whatever it is known for. */
export const isRun = (kind: Mark["of"]): boolean => ["command", "tests", "install", "build", "commit", "push"].includes(kind);

const markOf = (step: Block): Mark => {
  const kind = stepKind(step);
  if (kind === "read" || kind === "edit") return { of: "file", name: nameOf(step) };
  return kind === "app" ? { of: "app", name: nameOf(step) } : { of: kind };
};

/** `now`: it is what the agent is on. `cwd`: where it works, which goes without saying. */
export function toldOf(step: Block, now: boolean, cwd = ""): Told {
  const stopped = step.tool?.status === "interrupted";
  const title = stepText(step, now || stopped || isPending(step));
  // What it is thinking grows as it is read.
  const detail = now && step.role === "reasoning" ? "" : stepDetail(step, cwd);
  return { mark: markOf(step), title, detail: detail === title ? "" : detail, state: now ? "now" : stopped ? "stopped" : stepFailed(step) ? "failed" : "done" };
}

/**
 * The step that is told of them all: the one it is on, or the last thing it did, which is no thought when there was more. Of several calls
 * written at once the first is the one that runs: the others wait for it, or to be allowed.
 */
export const stepNow = (steps: readonly Block[], live: boolean): Block => (live ? steps.find(isPending) : (steps.findLast(({ role }) => role === "tool") ?? steps.findLast(isTold))) ?? steps.at(-1)!;

/**
 * The steps one after the other, with the time of each. One that nobody timed goes on until the next begins. `ms`: how long they all took, once
 * they are over. `took`: how long each thought did.
 */
export function spansOf(steps: readonly Block[], live: boolean, ms: number | null, took: ReadonlyMap<string, number>): Span[] {
  const start = steps[0]?.at;
  const end = !live && ms !== null && start !== undefined ? start + ms : undefined;
  let from = 0;
  return steps.flatMap((step, at) => {
    if (!isTold(step) && !(live && at === steps.length - 1)) return [];
    const next = at === steps.length - 1 ? end : steps[at + 1]!.at;
    const until = step.at !== undefined && next !== undefined && next > step.at ? next - step.at : null;
    const span = { id: step.id, ms: isPending(step) ? null : (step.tool?.durationMs ?? took.get(step.id) ?? until), from };
    from += span.ms ?? 0;
    return [span];
  });
}

type Held = { blocks: ReadonlyMap<string, Block>; took: ReadonlyMap<string, number> };

/** Makes something of some of a chat's blocks: again only when one of them is another, and the same one while it says the same. */
export function madeOf<T>(ids: readonly string[], make: (blocks: Block[], took: Held["took"]) => T): (chat: Held) => T {
  let held: { from: Block[]; words: string; made: T } | null = null;
  return ({ blocks, took }) => {
    const from = ids.flatMap((id) => blocks.get(id) ?? []);
    if (held && from.length === held.from.length && from.every((block, at) => block === held!.from[at])) return held.made;
    const made = make(from, took);
    const words = JSON.stringify(made);
    held = { from, words, made: held?.words === words ? held.made : made };
    return held.made;
  };
}
