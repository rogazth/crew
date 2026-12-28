import { expect, it } from "vitest";
import { drawnText } from "./drawnText";
import { footnotesOf } from "./footnotes";
import { markdownReader } from "./markdown";

const notesOf = (text: string, growing = false) => {
  const { numbers, notes } = footnotesOf(markdownReader()(text, growing), growing);
  return { numbers: [...numbers], notes: notes.map(({ label, number }) => [label, number]) };
};

it("goes by the order the text sends to them, whatever they are called", () => {
  expect(notesOf("Two[^b] and one[^A], and two again[^b].\n\n[^a]: One\n[^b]: Two")).toEqual({
    numbers: [["b", 1], ["a", 2]],
    notes: [["b", 1], ["a", 2]],
  });
});

it("keeps the number of one that is not there, and shows one that nothing sends to", () => {
  expect(notesOf("Gone[^1].\n\n[^2]: Alone")).toEqual({ numbers: [["1", 1], ["2", 2]], notes: [["2", 2]] });
});

it("leaves a pattern as its letters once it is whole", () => {
  expect(notesOf("Use [^a-z] for it")).toEqual({ numbers: [], notes: [] });
});

it("reads a note of several lines, and what comes after it apart", () => {
  const blocks = markdownReader()("Said[^1].\n\n[^1]: One\nand on\n\n    - its list\n\nAfter", false).filter(({ type }) => type !== "space");
  expect(blocks.map(({ type }) => type)).toEqual(["paragraph", "footnote", "paragraph"]);
});

it("is found by what it says and not by its mark", () => {
  expect(drawnText("The timeline[^1].\n\n[^1]: Only *weekdays*").replace(/\s+/g, " ")).toBe("The timeline . Only weekdays");
});
