import { seen } from "./seen";

/** What an agent wants to do, for its picture. */
export type AskKind = "command" | "edit" | "file" | "search" | "web" | "connector" | "agent" | "plan" | "access" | "rule" | "asks" | "tool";

export type AskFact = { name: string; value: string };

/** What it would run or write, as it is. `old`: it goes away. */
export type AskPart = { text: string; old?: boolean };

/**
 * What a card says, whichever provider asked: each names its tools and their input its own way. Its lines are for the eye already (`seen.ts`);
 * the body and the values of its facts are as they came, and the card draws them so nothing in them hides.
 */
export type AskView = {
  kind: AskKind;
  title: string;
  /** Something of its own under the title: what the command is for, the folder of the file. */
  line?: string;
  body: AskPart[];
  /** Its words are to be read, and are no code. */
  prose: boolean;
  /** All else that was asked for: nothing is left out of a card without a word. */
  facts: AskFact[];
  /** What it was, once it was answered. */
  was: string;
};

/** The parts of a view that are there. */
export const viewOf = (kind: AskKind, title: string, { line, was = title, ...more }: Partial<Omit<AskView, "line">> & { line?: string | undefined } = {}): AskView => ({
  kind,
  title: seen(title),
  body: [],
  facts: [],
  prose: false,
  ...more,
  was: seen(was),
  ...(line && { line: seen(line) }),
});

export const partsOf = (text: string | undefined): AskPart[] => (text ? [{ text }] : []);
