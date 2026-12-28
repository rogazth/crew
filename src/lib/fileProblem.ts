import { failureText } from "./failure";

/** Why a file can't be shown. `away`: its machine is. `damaged`: it is not what its name says, or nothing here reads that kind of it. */
export type FileProblem = { is: "gone" | "folder" | "locked" | "binary" | "large" | "away" | Unread } | { is: "other"; said: string };
type Unread = "damaged" | "password" | "unplayable";

/** Its bytes are here, and nothing could be made of them. */
export class NotRead extends Error {
  constructor(
    readonly is: Unread,
    cause?: unknown,
  ) {
    super(`Not read: ${is}`, { cause });
  }
}

/** What its machine answered, which is in Rust's words. */
export function problemOf(failure: unknown): FileProblem {
  if (failure instanceof NotRead) return { is: failure.is };
  const said = failure instanceof Error ? failure.message : String(failure);
  if (failure instanceof Error && failure.name === "EnvDown") return { is: "away" };
  if (/valid utf-8/i.test(said)) return { is: "binary" };
  if (/is a directory|os error 21\b/i.test(said)) return { is: "folder" };
  if (/no such file|not a directory|os error (?:2|20)\b/i.test(said)) return { is: "gone" };
  if (/permission denied|not permitted|os error (?:1|13)\b/i.test(said)) return { is: "locked" };
  if (/too large/i.test(said)) return { is: "large" };
  return { is: "other", said: failureText(failure) };
}

const SAID = {
  gone: (what: string) => `This ${what} is not there`,
  folder: () => "This is a folder",
  locked: (what: string) => `No permission to read this ${what}`,
  binary: () => "This file is not text",
  large: () => "This file is too big to open here",
  away: () => "Can’t reach its machine",
  damaged: () => "This file could not be read",
  password: () => "This file has a password",
  unplayable: () => "This file can’t be played here",
};

/** What it says in the place of what could not be read. */
export const problemText = (problem: FileProblem, what: "file" | "folder" = "file"): string => (problem.is === "other" ? problem.said : SAID[problem.is](what));

/** Another app may do better with it. */
export const mayOpenOut = ({ is }: FileProblem): boolean => is === "binary" || is === "large" || is === "damaged" || is === "password" || is === "unplayable";
