import { partsOf, viewOf, type AskKind, type AskView } from "./askView";
import type { Question } from "./blocks";
import type { BlockConfirm } from "./protocol";

/** What the person has said of one question so far: of its choices, and in their words. */
export type Said = { picked: readonly string[]; other: string };
export const UNSAID: Said = { picked: [], other: "" };

export const isSaid = ({ picked, other }: Said): boolean => picked.length > 0 || other.trim() !== "";

/** A choice is pressed. Where only one can be given, it takes the place of any other answer. */
export function pressed({ multiSelect }: Question, { picked, other }: Said, label: string): Said {
  if (!multiSelect) return { picked: [label], other: "" };
  return { picked: picked.includes(label) ? picked.filter((one) => one !== label) : [...picked, label], other };
}

export const written = ({ multiSelect }: Question, { picked }: Said, other: string): Said => ({ picked: multiSelect || !other.trim() ? picked : [], other });

/** Another of the choices with the arrows, round from the last to the first. */
export const beside = ({ options }: Question, label: string, by: 1 | -1): string => options[(options.findIndex((one) => one.label === label) + by + options.length) % options.length]!.label;

/** The answers as the provider takes them: by question, several in one line. Two questions with the same words can only have one answer: it is both, in order. */
export function answersOf(questions: readonly Question[], said: readonly (Said | undefined)[]): Record<string, string> {
  const answers = new Map<string, string[]>();
  questions.forEach(({ question }, at) => {
    const { picked, other } = said[at] ?? UNSAID;
    answers.set(question, [...(answers.get(question) ?? []), ...picked, ...(other.trim() ? [other.trim()] : [])]);
  });
  return Object.fromEntries([...answers].map(([question, words]) => [question, words.join(", ")]));
}

/** A change an agent asked for: what it is, and the words of its two answers. */
export type ChangeView = AskView & { keep: string; make: string };

const CHANGES: Record<BlockConfirm["kind"], { kind: AskKind; of: string }> = {
  description: { kind: "edit", of: "its description" },
  workspaceDescription: { kind: "edit", of: "the workspace's description" },
  workspaceIcon: { kind: "edit", of: "the workspace's image" },
  workspaceRules: { kind: "rule", of: "a workspace rule" },
  memory: { kind: "rule", of: "a memory" },
};

export function changeView({ kind, action, body, before, image }: BlockConfirm): ChangeView {
  const change = CHANGES[kind];
  const verb = action === "remove" ? "Remove" : action === "add" ? "Save" : "Change";
  const now = action === "remove" ? undefined : body;
  const line = kind === "workspaceIcon" ? (image ? body : "Back to its initials") : undefined;
  return {
    ...viewOf(change.kind, `${verb} ${change.of}`, { prose: true, line, body: kind === "workspaceIcon" ? [] : [...(before ? [{ text: before, old: true }] : []), ...partsOf(now)] }),
    keep: verb === "Save" ? "Don't save" : "Keep as is",
    make: verb,
  };
}

/** How a change ended. One that was not made says why. */
export const changeEnd = (state: BlockConfirm["state"], action: string): string =>
  ({ pending: "", applied: action === "add" ? "Saved" : action === "remove" ? "Removed" : "Changed", declined: action === "add" ? "Not saved" : "Kept as it was", stale: "Changed meanwhile", replaced: "Asked again" })[state];
