// Crew is described on its own terms: nothing in git, by content or by name, points at another
// product's work. The names are kept encoded, so that this file does not carry them either.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
/** One pattern for each: in one word or in two, in any case. */
const NAMED = new RegExp(
  ["dDNbIF8tXT9jb2Rl", "ZHVza1sgXy1dP2JvdA==", "KD88IVthLXpdKXplcm9uKD8hW2Etel0p", "YWZmZWN0WyBfLV0/dWk=", "ZmFtaWx5WyBfLV0/dWk="].map((name) => Buffer.from(name, "base64").toString()).join("|"),
  "i",
);
/** Hashes and the names of dependencies. */
const SKIPPED = new Set(["package-lock.json", "Cargo.lock"]);

function mentions(file) {
  const found = NAMED.test(file) ? [`${file} (its name)`] : [];
  let content;
  try {
    content = readFileSync(path.join(ROOT, file));
  } catch {
    return found; // deleted and not committed yet
  }
  if (content.includes(0)) return found;
  const text = content.toString("utf8");
  if (!NAMED.test(text)) return found;
  return [...found, ...text.split("\n").flatMap((line, at) => (NAMED.test(line) ? [`${file}:${at + 1}`] : []))];
}

describe("the names of other products", () => {
  it("are nowhere in what git keeps", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0");
    expect(files.filter((file) => file && !SKIPPED.has(file)).flatMap(mentions)).toEqual([]);
  });

  it("are found inside a word or in two, and are not taken for plain words", () => {
    const [two, , one, three] = NAMED.source.split("|").map((name) => name.replace(/\(.*?\)/g, ""));
    const spelled = (name, between) => name.replace("[ _-]?", between);
    for (const written of [spelled(two, " "), spelled(two, "").toUpperCase(), `the ${one}.`, `use${spelled(three, "")}Button`, `${spelled(three, "-")}.png`]) expect(NAMED.test(written)).toBe(true);
    for (const written of ["on_stream_zero_never", "zeroNow", "a side effect, uid"]) expect(NAMED.test(written)).toBe(false);
  });
});
