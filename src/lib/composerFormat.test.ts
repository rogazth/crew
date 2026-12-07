import { describe, expect, it } from "vitest";
import {
  codeRuns,
  continueList,
  drawnLines,
  indentList,
  listColumns,
  listItemAt,
  listLines,
  listStart,
  onIndentedListLine,
  onListLine,
  removeListMarker,
  renumber,
  type TextEdit,
} from "./composerFormat";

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
    expect(listItemAt("x\n  12) b", 5)).toMatchObject({ lineStart: 2, indent: "  ", marker: "12)", contentStart: 8 });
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
    expect(cont("+ one|")).toBe("+ one\n+ |");
  });
  it("keeps the indent and the spacing after the marker", () => {
    expect(cont("  - nested|")).toBe("  - nested\n  - |");
    expect(cont("\t-   wide|")).toBe("\t-   wide\n\t-   |");
  });
  it("counts numbers up, keeping the separator", () => {
    expect(cont("1. one|")).toBe("1. one\n2. |");
    expect(cont("9) nine|")).toBe("9) nine\n10) |");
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
    expect(indent("    - one|", -1)).toBe("  - one|");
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

describe("listLines", () => {
  const read = (text: string) => listLines(text).map((line) => `${line.depth}:${line.label || line.marker}`);
  it("numbers each depth its own way: 1, then a, then i, and round again", () => {
    expect(read("1. a\n   1. b\n      1. c\n         1. d\n   2. e\n2. f")).toEqual(["0:1.", "1:a.", "2:i.", "3:1.", "1:b.", "0:2."]);
    expect(read("1) a\n   27) b\n      4) c")).toEqual(["0:1)", "1:aa)", "2:iv)"]);
  });
  it("counts depth by the lists around an item, not by its spaces, and bullets do not count as numbering", () => {
    expect(read("- a\n    - b\n  - c")).toEqual(["0:-", "1:-", "1:-"]);
    expect(read("- a\n  1. b\n     1. c")).toEqual(["0:-", "1:1.", "2:a."]);
    expect(read("   - alone")).toEqual(["0:-"]);
  });
  it("gives a list the width of its widest number, and an item the widths of the lists around it", () => {
    const lines = listLines("9. a\n10. b\n    - c\n      1. d");
    expect(lines.map((line) => line.chars)).toEqual([2, 2, 0, 1]);
    expect(lines.map((line) => line.outer)).toEqual([[], [], [2], [2, 0]]);
  });
  it("reads nothing inside a code fence", () => {
    expect(read("- a\n```\n1. code\n```\n- b")).toEqual(["0:-", "0:-"]);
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

describe("onListLine / onIndentedListLine", () => {
  it("tells list lines apart", () => {
    expect(onListLine("a\n- b", 4)).toBe(true);
    expect(onListLine("a\n- b", 1)).toBe(false);
    expect(onIndentedListLine("  - b", 3)).toBe(true);
    expect(onIndentedListLine("- b", 3)).toBe(false);
    expect(onIndentedListLine("  plain", 3)).toBe(false);
  });
});

describe("drawnLines", () => {
  const shape = (text: string) =>
    drawnLines(text).map((line) => (line.kind === "text" ? line.text : `${line.item.depth}:${line.item.label || "•"}${line.box}|${line.text}`));
  it("draws list items with their place and text, and keeps the rest and empty lines as they are", () => {
    expect(shape("Mira:\n- a\n  1. x\n  2. y\n\n# no es un título")).toEqual(["Mira:", "0:•|a", "1:1.|x", "1:2.|y", "", "# no es un título"]);
  });
  it("shows a task's box, and nothing of a list inside a fence", () => {
    expect(shape("- [x] hecho\n- [ ] falta")).toEqual(["0:•[x]|hecho", "0:•[ ]|falta"]);
    expect(shape("```\n- a\n```")).toEqual(["```", "- a", "```"]);
  });
  it("gives a nested item the columns of the lists around it", () => {
    const nested = drawnLines("1. a\n   - b")[1]!;
    expect(nested.kind === "item" && listColumns(nested.item)).toEqual({ pad: "calc(1ch + 0.9em + 0.25em)", mark: "calc(1.5em)" });
  });
});

describe("codeRuns", () => {
  it("cuts inline code out of a line, without its ticks", () => {
    expect(codeRuns("run `npm test` now")).toEqual([
      { code: false, text: "run " },
      { code: true, text: "npm test" },
      { code: false, text: " now" },
    ]);
    expect(codeRuns("no `close")).toEqual([{ code: false, text: "no `close" }]);
    expect(codeRuns("``` fence")).toEqual([{ code: false, text: "``` fence" }]);
  });
});
