import type { EditHunk } from "./protocol";

/** A line of a change: it goes, it comes, it is around them, or it says where they are. `empty`: so many with nothing in them, told by their number. */
export type DiffLine = { side: "old" | "new" | "same" | "part" } & ({ text: string } | { empty: number });

/** What tells of a file before the first of its changes. */
const HEAD = /^(?:diff |index [\da-f]+\.\.|--- |\+\+\+ |(?:new|deleted) file mode |(?:old|new) mode |rename (?:from|to) |similarity index )/;

/** A patch as it is written: each line opens with its sign. */
export function linesOfPatch(patch: string): DiffLine[] {
  let within = !HEAD.test(patch);
  return patch.split("\n").map((line, at, all): DiffLine => {
    if (line.startsWith("@@")) within = true;
    // Another file starts. A line that goes may look like it, as "-- a comment" does, but for what follows.
    else if (line.startsWith("diff ") || (line.startsWith("--- ") && all[at + 1]?.startsWith("+++ "))) within = false;
    if (line.startsWith("@@") || line.startsWith("\\ ") || (!within && HEAD.test(line))) return { side: "part", text: line };
    if (line[0] === "-") return { side: "old", text: line.slice(1) };
    if (line[0] === "+") return { side: "new", text: line.slice(1) };
    return { side: "same", text: line.replace(/^ /, "") };
  });
}

/** Text as the lines of one side. None when there is nothing in it. */
export const linesOn = (side: "old" | "new", text: string): DiffLine[] => (text ? text.replace(/\r?\n$/, "").split("\n").map((line) => ({ side, text: line })) : []);

/** The changes of an edit, one after the other. */
export const linesOfHunks = (hunks: readonly EditHunk[]): DiffLine[] => hunks.flatMap(({ before, after }) => [...linesOn("old", before), ...linesOn("new", after)]);
