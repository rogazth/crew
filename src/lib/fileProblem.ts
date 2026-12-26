import { failureText } from "./failure";

/** Why a file can't be shown. `away`: its machine is. */
export type FileProblem = { is: "gone" | "folder" | "locked" | "binary" | "large" | "away" } | { is: "other"; said: string };

/** What its machine answered, which is in Rust's words. */
export function problemOf(failure: unknown): FileProblem {
  const said = failure instanceof Error ? failure.message : String(failure);
  if (failure instanceof Error && failure.name === "EnvDown") return { is: "away" };
  if (/valid utf-8/i.test(said)) return { is: "binary" };
  if (/is a directory|os error 21\b/i.test(said)) return { is: "folder" };
  if (/no such file|not a directory|os error (?:2|20)\b/i.test(said)) return { is: "gone" };
  if (/permission denied|not permitted|os error (?:1|13)\b/i.test(said)) return { is: "locked" };
  if (/too large/i.test(said)) return { is: "large" };
  return { is: "other", said: failureText(failure) };
}
