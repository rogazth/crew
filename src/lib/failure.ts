import { showToast } from "./toasts";

const INSIDE = "Something went wrong inside Crew. Try again, and restart Crew if it keeps happening.";

/** What the system, the store or the protocol says of a failure, and what it means to whoever reads it. */
const PLAIN: [RegExp, string][] = [
  [/\bENOSPC\b|os error 28\b|no space left on device|database or disk is full/i, "There isn’t enough space on the disk."],
  [/\bEROFS\b|os error 30\b/i, "That disk is read-only."],
  [/\b(EACCES|EPERM)\b|os error (1|13)\)/i, "Crew doesn’t have permission to do that."],
  [/\bENOENT\b|os error 2\)/i, "The file or folder isn’t there anymore."],
  [/\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH)\b|error sending request|os error (51|54|60|61|65|101|104|110|111|113)\)/i, "Couldn’t connect. Check the connection and try again."],
  // An older Crew on the other side of the call.
  [/^Unknown method /, "This machine needs an update. Update it in Settings › Machines."],
  [/database is locked|database disk image|disk I\/O error|constraint failed|query returned no rows/i, INSIDE],
  [/^(invalid (type|value|length)|unknown (variant|field)|missing field|expected value|trailing )| at line \d+ column \d+$/i, INSIDE],
  [/^task \d+ (panicked|was cancelled)|^(TypeError|RangeError|ReferenceError)\b|^Cannot read propert|is not a function$/i, INSIDE],
];

/**
 * Why something failed, for the person to read. What Crew wrote for them stays
 * as it is; what came raw from the system or the code is said in plain words.
 */
export function failureText(failure: unknown): string {
  const raw = (failure instanceof Error ? failure.message : String(failure))
    .replace(/^Error invoking remote method '[^']+': /, "")
    .replace(/^Error: /, "")
    .trim();
  const kind = failure instanceof TypeError || failure instanceof RangeError || failure instanceof ReferenceError;
  const plain = raw === "" || kind ? INSIDE : PLAIN.find(([pattern]) => pattern.test(raw))?.[1];
  if (plain) {
    console.warn("failure:", failure);
    return plain;
  }
  const said = raw.replace(/^(git: )?(fatal|error): /, "").replace(/ \(os error \d+\)/g, "");
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** Says in a notice what could not be done, and why. */
export function showFailure(title: string, failure: unknown): void {
  showToast({ title, body: failureText(failure), source: "error", target: null });
}
