import { describe, expect, it } from "vitest";
import { plainLine, plainText } from "./plainText";

describe("Markdown without its marks", () => {
  it("keeps the words and the paragraphs", () => {
    expect(plainText("# Today\n\nRead [the notes](https://a.b) and `run`\n\n\n- one\n- __two__\n```\ncode\n```")).toBe("Today\n\nRead the notes and run\n\n- one\n- two\n\ncode");
  });

  it("leaves what only looks like one", () => {
    expect(plainText("snake__case__name, `__init__.py` and 2 * 3")).toBe("snake__case__name, __init__.py and 2 * 3");
  });

  it("has no number of a note, and has what the note says", () => {
    expect(plainText("The timeline[^1] and [^a-z].\n\n[^1]: Only weekdays")).toBe("The timeline and [^a-z].\n\nOnly weekdays");
  });

  it("is its first words, in a line", () => {
    expect(plainLine("\n---\n1. **Two** left\n2. more")).toBe("Two left");
  });
});
