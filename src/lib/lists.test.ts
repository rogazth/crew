import { describe, expect, it } from "vitest";
import {
continueList, indentList, layoutOf, listItemAt, listStart, openingOf, removeListMarker, renumber, type TextEdit} from "./lists";

/** Applies an edit to a string, the caret written as `|` (or a selection as `[`…`]`). */
function run(edit: TextEdit | null, text: string): string | null {
  if (!edit) return null;
  const next = text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
  if (edit.selStart === edit.selEnd) return next.slice(0, edit.selStart) + "|" + next.slice(edit.selStart);
  return next.slice(0, edit.selStart) + "[" + next.slice(edit.selStart, edit.selEnd) + "]" + next.slice(edit.selEnd);
}

/** Reads `|` or `[`…`]` out of a string as the selection. */
function caret(marked: string): { text: string; start: number; end: number } {
  if (marked.includes("|")) {
    const at = marked.indexOf("|");
    return { text: marked.replace("|", ""), start: at, end: at };
  }
  const start = marked.indexOf("[");
  const end = marked.indexOf("]") - 1;
  return { text: marked.replace("[", "").replace("]", ""), start, end };
}

const cont = (marked: string) => {
  const { text, start, end } = caret(marked);
  return run(continueList(text, start, end), text);
};
const indent = (marked: string, direction: 1 | -1) => {
  const { text, start, end } = caret(marked);
  return run(indentList(text, start, end, direction), text);
};
/** The text with its lists renumbered around `at`, as the editor does after an edit there. */
const counted = (text: string, at: number, start: number | null = null) =>
  renumber(text, [at], start).reduceRight((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), text);
/** An edit and the renumbering that follows it, the caret left out. */
const typed = (edit: TextEdit | null, text: string) => {
  if (!edit) return null;
  const next = text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
  return counted(next, edit.selStart, listStart(text, edit.start));
};

describe("listItemAt", () => {
  it("reads bullets, numbers, indent and task boxes", () => {
    expect(listItemAt("- a", 3)).toMatchObject({ indent: "", marker: "-", gap: " ", contentStart: 2 });
    expect(listItemAt("11) a\n  12) b", 9)).toMatchObject({ lineStart: 6, indent: "  ", marker: "12)", contentStart: 12 });
    expect(listItemAt("* [x] done", 0)).toMatchObject({ marker: "*", gap: " [x] " });
  });
  it("is not fooled by text that only looks like a marker", () => {
    expect(listItemAt("-a", 1)).toBeNull();
    expect(listItemAt("**bold**", 2)).toBeNull();
    expect(listItemAt("a - b", 4)).toBeNull();
    expect(listItemAt("1.5 is a number", 3)).toBeNull();
    expect(listItemAt("-", 1)).toBeNull();
  });
});

describe("continueList", () => {
  it("carries a bullet on", () => {
    expect(cont("- one|")).toBe("- one\n- |");
    expect(cont("* one|")).toBe("* one\n* |");
  });
  it("keeps the indent and the spacing after the marker", () => {
    expect(cont("  - nested|")).toBe("  - nested\n  - |");
    expect(cont("\t-   wide|")).toBe("\t-   wide\n\t-   |");
  });
  it("counts numbers up, keeping the separator", () => {
    expect(cont("1. one|")).toBe("1. one\n2. |");
    expect(cont("8) eight\n9) nine|")).toBe("8) eight\n9) nine\n10) |");
  });
  it("starts a task box unticked", () => {
    expect(cont("- [x] done|")).toBe("- [x] done\n- [ ] |");
    expect(cont("- [ ] todo|")).toBe("- [ ] todo\n- [ ] |");
  });
  it("splits an item at the caret, the rest going to the new item", () => {
    expect(cont("- ab|cd")).toBe("- ab\n- |cd");
  });
  it("replaces a selection inside the item", () => {
    expect(cont("- a[bc]d")).toBe("- a\n- |d");
  });
  it("works on a line in the middle of the text", () => {
    expect(cont("intro\n- one|\nafter")).toBe("intro\n- one\n- |\nafter");
  });
  it("ends the list on an empty item, leaving the line empty", () => {
    expect(cont("- one\n- |")).toBe("- one\n|");
    expect(cont("1. one\n2. |")).toBe("1. one\n|");
    expect(cont("- [ ] |")).toBe("|");
    expect(cont("- one\n-   |\nnext")).toBe("- one\n|\nnext");
  });
  it("moves an empty nested item out a level, as an item of the list around it", () => {
    expect(cont("- one\n  - |")).toBe("- one\n- |");
    expect(cont("1. one\n   - a\n   - |")).toBe("1. one\n   - a\n2. |");
    expect(cont("1. one\n   1. a\n   2. |\n2. two")).toBe("1. one\n   1. a\n2. |\n2. two");
  });
  it("leaves ordinary lines and carets in the marker to the textarea", () => {
    expect(cont("plain|")).toBeNull();
    expect(cont("|- one")).toBeNull();
    expect(cont("-| one")).toBeNull();
    expect(cont("")).toBeNull();
    expect(cont("- one\nplain|")).toBeNull();
  });
  it("leaves a selection that runs past the line to the textarea", () => {
    expect(cont("- o[ne\nmo]re")).toBeNull();
  });
});

describe("removeListMarker", () => {
  it("takes an empty item and the line break before it, at once", () => {
    expect(removeListMarker("1. Test\n2. ", 11)).toEqual({ start: 7, end: 11, insert: "", selStart: 7, selEnd: 7 });
    expect(removeListMarker("- a\n  - \nb", 8)).toEqual({ start: 3, end: 8, insert: "", selStart: 3, selEnd: 3 });
  });
  it("keeps an item's text as a plain line", () => {
    expect(removeListMarker("- a\n* b", 6)).toEqual({ start: 4, end: 6, insert: "", selStart: 4, selEnd: 4 });
  });
  it("on the first line, takes only the marker", () => {
    expect(removeListMarker("- ", 2)).toEqual({ start: 0, end: 2, insert: "", selStart: 0, selEnd: 0 });
  });
  it("leaves carets elsewhere and selections to the textarea", () => {
    expect(removeListMarker("- ab", 3)).toBeNull();
    expect(removeListMarker("- ab", 1)).toBeNull();
    expect(removeListMarker("- ab", 2, 4)).toBeNull();
    expect(removeListMarker("plain", 5)).toBeNull();
  });
});

describe("indentList", () => {
  it("moves an item in under the one above, at the column its text starts at", () => {
    expect(indent("- one\n- two|", 1)).toBe("- one\n  - two|");
    expect(indent("1. one\n2. t|wo", 1)).toBe("1. one\n   2. t|wo");
    expect(indent("10. one\n11. two|", 1)).toBe("10. one\n    11. two|");
  });
  it("leaves a list's first item alone: there is nothing to go under", () => {
    expect(indent("- one|", 1)).toBeNull();
    expect(indent("a\n1. x|y", 1)).toBeNull();
    expect(indent("- one\n  - two|", 1)).toBeNull();
  });
  it("joins the list the item above already holds", () => {
    expect(indent("1. one\n     - a\n2. two|", 1)).toBe("1. one\n     - a\n     2. two|");
  });
  it("takes what is nested in an item along with it", () => {
    expect(indent("1. one\n2. two|\n  - a\n  - b\n3. three", 1)).toBe("1. one\n   2. two|\n      - a\n      - b\n3. three");
    expect(indent("- one\n  - two|\n    - a\n- three", -1)).toBe("- one\n- two|\n  - a\n- three");
  });
  it("moves an item out into the list around it, with that list's marker", () => {
    expect(indent("1. one\n   - a|\n2. two", -1)).toBe("1. one\n2. a|\n2. two");
    expect(indent("- one\n  1. a|", -1)).toBe("- one\n- a|");
    expect(indent("- one\n  - [ ] a|", -1)).toBe("- one\n- [ ] a|");
  });
  it("with no list around it, outdents by two spaces, or one tab, or what indent there is", () => {
    expect(indent("   - one|", -1)).toBe(" - one|");
    expect(indent("\t- one|", -1)).toBe("- one|");
    expect(indent(" - one|", -1)).toBe("- one|");
  });
  it("leaves an unindented item or a plain line alone", () => {
    expect(indent("- one|", -1)).toBeNull();
    expect(indent("plain|", 1)).toBeNull();
    expect(indent("  plain|", -1)).toBeNull();
  });
  it("moves every list line of a selection, as one edit", () => {
    expect(indent("- z\n- [a\n- b]", 1)).toBe("- z\n  - [a\n  - b]");
    // Each run of items moves by its own first line: `y` opens its list, so it and `b` stay.
    expect(indent("- z\n- [a\ntext\n- y\n- b]", 1)).toBe("- z\n  - [a\ntext\n- y\n- b]");
    expect(indent("- z\n- [a\ntext\n- y\n  - b]", -1)).toBe("- z\n- [a\ntext\n- y\n- b]");
    expect(indent("  - [a\n  - b]", -1)).toBe("- [a\n- b]");
  });
  it("does not take in the line a selection ends at the start of", () => {
    expect(indent("- z\n- [a\n]- b", 1)).toBe("- z\n  - [a\n]- b");
  });
  it("lands a caret inside removed indent at the line start", () => {
    expect(indent(" | - one", -1)).toBe("|- one");
  });
});

/** Each line that is an item, by its depth and what it opens with. */
const read = (text: string) => [...layoutOf(text.split("\n")).items.values()].map(({ depth, label, box }) => `${depth}:${label || "-"}${box ? ` ${box}` : ""}`);

describe("how a text is laid out", () => {
  it("counts depth by the lists around an item, not by its spaces", () => {
    expect(read("- a\n    - b\n  - c")).toEqual(["0:-", "1:-", "1:-"]);
    expect(read("1. a\n   27. b\n2. c")).toEqual(["0:1.", "1:27.", "0:2."]);
    expect(read("- [x] a\n- [ ] b")).toEqual(["0:- done", "0:- open"]);
  });
  it("says of an item where its words start, and how long its list's numbers are", () => {
    const { items } = layoutOf(["Hi", "9. a", "10. b", "    - c"]);
    expect([...items.keys()]).toEqual([1, 2, 3]);
    expect([...items.values()].map(({ opens, digits }) => [opens, digits])).toEqual([[3, 2], [4, 2], [6, 0]]);
  });
  it("reads nothing in code, closed or not", () => {
    expect(read("- a\n```\n1. code\n```\n- b")).toEqual(["0:-", "0:-"]);
    expect(layoutOf(["a", "```ts", "- b"]).fences).toEqual([{ first: 1, last: 3, closed: false }]);
    expect(layoutOf(["```", "a", "~~~", "````", "b"]).fences).toEqual([{ first: 0, last: 3, closed: true }]);
    expect(layoutOf(["```run``` it", "a"]).fences).toEqual([]);
  });
  it("leaves alone what only looks like a list", () => {
    for (const text of [
      "- const a = 1;\n+ const a = 2;",
      "@@ -1 +1 @@\n- a\n- b",
      "steps:\n  - name: test\n    run: npm test",
      "* main\n  develop",
      "    - four spaces",
      "I was born in\n12. December and",
      "2026. That was a year",
      "+ a\n+ b",
      "-a\n1.5 b",
    ])
      expect(read(text), text).toEqual([]);
  });
  it("a number goes on after a gap, and starts nothing by itself", () => {
    expect(read("1. a\n\n2. b")).toEqual(["0:1.", "0:2."]);
    expect(read("3. a")).toEqual([]);
  });
  it("a line whose words change opens as it did", () => {
    expect(openingOf("- a")).toBe(openingOf("- other"));
    for (const [a, b] of [["- a", "a"], ["a", ""], ["a", "+ a"], ["  a", "  a: b"], ["1. a", "2. a"], ["```", "```ts"]]) expect(openingOf(a!), a).not.toBe(openingOf(b!));
  });
});

describe("renumber", () => {
  it("gives every item of the list its place", () => {
    expect(counted("1. a\n2. b\n3. new\n3. c\n4. d", 0)).toBe("1. a\n2. b\n3. new\n4. c\n5. d");
    expect(counted("8. a\n9. b\n9. c", 0)).toBe("8. a\n9. b\n10. c");
  });
  it("counts from the first item's own number, and a list inside another from 1", () => {
    expect(counted("5. a\n1. b", 0)).toBe("5. a\n6. b");
    expect(counted("1. a\n   4. x\n   9. y\n7. b", 0)).toBe("1. a\n   1. x\n   2. y\n2. b");
  });
  it("keeps the start a list had when its first item goes", () => {
    expect(counted("2. b\n3. c", 0, 1)).toBe("1. b\n2. c");
    expect(counted("6. b\n7. c", 0, 5)).toBe("5. b\n6. c");
  });
  it("starts a new list where the bullet or the separator changes", () => {
    expect(counted("1. a\n- b\n5. c\n1) d\n1) e", 0)).toBe("1. a\n- b\n5. c\n1) d\n2) e");
  });
  it("touches only the run of items the edit is in, and no code", () => {
    expect(counted("1. a\n1. b\n\n1. c\n1. d", 0)).toBe("1. a\n2. b\n\n1. c\n1. d");
    expect(counted("text\n1. a\n1. b", 0)).toBe("text\n1. a\n1. b");
    expect(counted("```\n1. a\n1. b\n```", 5)).toBe("```\n1. a\n1. b\n```");
  });
});

describe("an edit and its renumbering", () => {
  const at = (marked: string) => caret(marked);
  it("makes room for an item added in the middle", () => {
    const { text, start } = at("1. a\n2. b|\n3. c");
    expect(typed(continueList(text, start), text)).toBe("1. a\n2. b\n3. \n4. c");
  });
  it("restarts an item moved in at 1, and closes the gap it left", () => {
    const { text, start, end } = at("1. a\n2. b|\n3. c");
    expect(typed(indentList(text, start, end, 1), text)).toBe("1. a\n   1. b\n2. c");
  });
  it("carries on the list an item moves out into", () => {
    const { text, start, end } = at("1. a\n   1. x\n   2. y|\n   3. z\n2. b");
    expect(typed(indentList(text, start, end, -1), text)).toBe("1. a\n   1. x\n2. y\n   1. z\n3. b");
  });
});
