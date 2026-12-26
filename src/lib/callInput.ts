import type { AskFact } from "./askView";
import { capitalized } from "./plainText";
import { timeInWords } from "./time";

export type Input = Record<string, unknown>;

export const isRecord = (value: unknown): value is Input => typeof value === "object" && value !== null && !Array.isArray(value);
const isEmpty = (value: unknown) => value === null || value === undefined || (typeof value === "string" ? value.trim() === "" : typeof value === "object" && Object.keys(value).length === 0);

/** What the CLIs call some of what they ask for, in words. */
const NAMES: Record<string, string> = {
  cwd: "Folder",
  workdir: "Folder",
  dangerouslyDisableSandbox: "Outside the sandbox",
  run_in_background: "In the background",
  is_background: "In the background",
  replace_all: "Everywhere in the file",
  replaceAll: "Everywhere in the file",
};

/** `reply_all` and `replyAll` are both "Reply all". */
export const nameOf = (key: string): string =>
  NAMES[key] ??
  capitalized(
    key
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .toLowerCase(),
  );

/** An argument of a command, as it would be typed. */
const typed = (word: string) => (/^[\w@%+=:,./~*?-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);

/** A value in words. One made of others is given whole. */
function said(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  // One to a line, unless one has lines of its own.
  if (Array.isArray(value) && value.every((one) => typeof one === "string" && one && !one.includes("\n"))) return value.join("\n");
  return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
}

const isLong = ({ value }: AskFact) => value.length > 160 || value.includes("\n");

/** The most a line under a title takes: a longer one is among the facts, where it does not push the rest away. */
export const LINE_MOST = 200;

/** Reads a call's input, and knows what of it nobody read: a card shows that as well. */
export function readerOf(input: Input) {
  const read = new Set<string>();
  const times = new Set<string>();
  const given: string[] = [];
  const take = (key: string, value: string) => {
    read.add(key);
    given.push(value);
    return value;
  };

  /** The first of these that says something. */
  const words = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = input[key];
      if (typeof value === "string" && value.trim()) return take(key, value);
      if (Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string")) return take(key, key === "command" ? value.map(typed).join(" ") : value.map((one) => (one.includes("\n") ? JSON.stringify(one) : one)).join("\n"));
    }
    return undefined;
  };
  /** Only when it fits in a line. */
  const line = (...keys: string[]): string | undefined => {
    const key = keys.find((one) => !isEmpty(input[one]));
    const value = key && input[key];
    return key && typeof value === "string" && value.length <= LINE_MOST && !value.trim().includes("\n") ? take(key, value.trim()) : undefined;
  };
  /** Said by the card in its own way. */
  const used = (...keys: string[]) => keys.forEach((key) => read.add(key));
  /** These say nothing when they are what a call does anyway, or empty. */
  const usual = (...keys: string[]) => {
    for (const key of keys) if (input[key] === false || isEmpty(input[key])) read.add(key);
  };

  /** Milliseconds, which are told as time. */
  const timed = (...keys: string[]) => {
    for (const key of keys) if (typeof input[key] === "number" && input[key] > 0) times.add(key);
  };

  /** What opencode knows of the same call: only told when it says something else. */
  const added = ([key, value]: [string, unknown]): [string, unknown][] => {
    if (key !== "metadata" || !isRecord(value) || given.length === 0) return [[key, value]];
    const more = Object.entries(value).filter(([, one]) => !given.includes(one as string));
    return more.length > 0 ? [[key, Object.fromEntries(more)]] : [];
  };

  /** Everything else, the short ones first: a long one does not hide them. `in`: what holds it, when it is not the call itself. */
  const rest = (holder = ""): AskFact[] => {
    const left = Object.entries(input)
      .filter(([key]) => !read.has(key))
      .flatMap(added);
    const facts = left.filter(([, value]) => !isEmpty(value)).map(([key, value]) => ({ name: holder + (holder ? nameOf(key).toLowerCase() : nameOf(key)), value: times.has(key) ? timeInWords(value as number) : said(value) }));
    const empty = left.filter(([, value]) => isEmpty(value)).map(([key]) => nameOf(key));
    return [...facts.filter((fact) => !isLong(fact)), ...(empty.length > 0 ? [{ name: `${holder}Left empty`, value: empty.join(", ") }] : []), ...facts.filter(isLong)];
  };

  return { words, line, used, usual, timed, rest };
}

export type Reader = ReturnType<typeof readerOf>;
