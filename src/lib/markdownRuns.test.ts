import { describe, expect, it } from "vitest";
import { groupRuns, isHeadingOnly, joinBubbles } from "./markdownRuns";

const kinds = (text: string) => groupRuns(text).map((run) => run.kind);

describe("groupRuns", () => {
  it("keeps prose, headings and lists together", () => {
    expect(groupRuns("# Title\n\nSome `code` and a | pipe.\n\n- one\n- two\n\n1. a\n2. b")).toEqual([
      { kind: "prose", text: "# Title\n\nSome `code` and a | pipe.\n\n- one\n- two\n\n1. a\n2. b" },
    ]);
  });

  it("keeps images that follow each other in one row, blank lines between them or not", () => {
    expect(groupRuns("Shots:\n\n![a](/a.png)\n![b](/b.png)\n\n![c](/c.png)\n\nAfter")).toEqual([
      { kind: "prose", text: "Shots:" },
      { kind: "wide", text: "![a](/a.png)\n![b](/b.png)\n![c](/c.png)" },
      { kind: "prose", text: "\nAfter" },
    ]);
  });

  it("takes an image out of the text however it was written, the words left whole", () => {
    expect(groupRuns("Here it is:\n![shot](/tmp/a.png)\nLooks right.")).toEqual([
      { kind: "prose", text: "Here it is:" },
      { kind: "wide", text: "![shot](/tmp/a.png)" },
      { kind: "prose", text: "Looks right." },
    ]);
    expect(groupRuns("The page ![shot](/tmp/a.png) loads, and the form ![form](/tmp/b.png).")).toEqual([
      { kind: "prose", text: "The page loads, and the form." },
      { kind: "wide", text: "![shot](/tmp/a.png)\n![form](/tmp/b.png)" },
    ]);
    expect(groupRuns("Before\n![a](/a.png) ![b](/b.png)\n![c](/c.png)\nAfter", { bot: true })).toEqual([
      { kind: "prose", text: "Before" },
      { kind: "wide", text: "![a](/a.png)\n![b](/b.png)\n![c](/c.png)" },
      { kind: "prose", text: "After" },
    ]);
  });

  it("leaves no list marker or heading behind an image, and keeps a heading as its caption", () => {
    expect(groupRuns("1. Home ![home](/a.png)\n2. ![settings](/b.png)\n3. Done")).toEqual([
      { kind: "prose", text: "1. Home" },
      { kind: "wide", text: "![home](/a.png)\n![settings](/b.png)" },
      { kind: "prose", text: "3. Done" },
    ]);
    expect(groupRuns("Intro\n\n## Result ![r](/r.png)")).toEqual([
      { kind: "prose", text: "Intro\n" },
      { kind: "prose", text: "## Result" },
      { kind: "wide", text: "![r](/r.png)" },
    ]);
  });

  it("keeps an image link whole, and leaves web images, code and escapes in the text", () => {
    expect(groupRuns("See [![a](/a.png)](https://x.dev) here")).toEqual([
      { kind: "prose", text: "See here" },
      { kind: "wide", text: "[![a](/a.png)](https://x.dev)" },
    ]);
    expect(kinds("A logo ![logo](https://x.dev/logo.png) here")).toEqual(["prose"]);
    expect(kinds("Write `![alt](/a.png)` for an image")).toEqual(["prose"]);
    expect(kinds("Not \\![alt](/a.png) an image")).toEqual(["prose"]);
    expect(kinds("```md\n![a](/a.png)\n```")).toEqual(["wide"]);
  });

  it("breaks fences, quotes, tables, rules and lone images out", () => {
    const text = [
      "Intro",
      "```ts",
      "const a = 1;",
      "```",
      "> quoted",
      "> more",
      "",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "---",
      "",
      "![img](x.png)",
      "Last",
    ].join("\n");
    expect(groupRuns(text)).toEqual([
      { kind: "prose", text: "Intro" },
      { kind: "wide", text: "```ts\nconst a = 1;\n```" },
      { kind: "wide", text: "> quoted\n> more" },
      { kind: "wide", text: "| a | b |\n|---|---|\n| 1 | 2 |" },
      { kind: "wide", text: "---" },
      { kind: "wide", text: "![img](x.png)" },
      { kind: "prose", text: "Last" },
    ]);
  });

  it("pulls a fence out of a list but leaves an indented one in", () => {
    expect(kinds("- item\n```sh\nls\n```\n- next")).toEqual(["prose", "wide", "prose"]);
    expect(kinds("- item\n\n    ```sh\n    ls\n    ```\n- next")).toEqual(["prose"]);
  });

  it("treats an unclosed fence as wide to the end while streaming", () => {
    expect(groupRuns("Text\n```ts\nconst x")).toEqual([
      { kind: "prose", text: "Text" },
      { kind: "wide", text: "```ts\nconst x" },
    ]);
  });

  it("reads dashes under text as a heading, not a rule", () => {
    expect(kinds("Title\n---\nbody")).toEqual(["prose"]);
    expect(kinds("Title\n\n---\n\nbody")).toEqual(["prose", "wide", "prose"]);
  });

  it("splits a closing heading off so it captions the wide block", () => {
    expect(groupRuns("Intro\n\n## Table\n\n| a |\n|---|\n| 1 |")).toEqual([
      { kind: "prose", text: "Intro\n" },
      { kind: "prose", text: "## Table\n" },
      { kind: "wide", text: "| a |\n|---|\n| 1 |" },
    ]);
    expect(kinds("## Only\n\n```\nx\n```")).toEqual(["prose", "wide"]);
  });

  it("drops blank-only runs", () => {
    expect(groupRuns("")).toEqual([]);
    expect(groupRuns("\n\n")).toEqual([]);
    expect(kinds("```\nx\n```\n\n")).toEqual(["wide"]);
  });
});

describe("isHeadingOnly", () => {
  it("is true for headings alone", () => {
    expect(isHeadingOnly("## Diff\n")).toBe(true);
    expect(isHeadingOnly("# A\n\n## B")).toBe(true);
    expect(isHeadingOnly("## Diff\n\nsee below")).toBe(false);
    expect(isHeadingOnly("#hashtag")).toBe(false);
  });
});

describe("groupRuns in a bot's reply", () => {
  const bot = (text: string, streaming = false) => groupRuns(text, { bot: true, streaming });
  const texts = (text: string) => bot(text).map((run) => run.text);

  it("cuts at a line of dashes, with or without a blank line before it", () => {
    expect(texts("One idea.\n---\nAnother.")).toEqual(["One idea.", "Another."]);
    expect(texts("One idea.\n\n---\n\nAnother.")).toEqual(["One idea.\n", "\nAnother."]);
    expect(texts("A\n---------\nB\n--- \nC")).toEqual(["A", "B", "C"]);
  });

  it("leaves a rule as a rule everywhere else", () => {
    expect(kinds("One idea.\n\n---\n\nAnother.")).toEqual(["prose", "wide", "prose"]);
    // A session's reply does not cut: dashes under text stay a heading.
    expect(groupRuns("Title\n---\nbody")).toEqual([{ kind: "prose", text: "Title\n---\nbody" }]);
  });

  it("cuts only three or more hyphens from column 0, nothing else on the line", () => {
    expect(bot("a\n--\nb")).toHaveLength(1);
    expect(bot("a\n- - -\nb")).toHaveLength(1);
    expect(bot("a\n***\nb")).toHaveLength(1);
    expect(bot("a\n\n***\n\nb").map((run) => run.kind)).toEqual(["prose", "wide", "prose"]);
    expect(bot("a\n  ---\nb")).toHaveLength(1);
    expect(bot("a\n--- b\nc")).toHaveLength(1);
    expect(bot("a\n> ---\nb").map((run) => run.kind)).toEqual(["prose", "wide", "prose"]);
  });

  it("leaves no empty bubble for a leading, trailing or repeated separator", () => {
    expect(texts("---\nA")).toEqual(["A"]);
    expect(texts("A\n---")).toEqual(["A"]);
    expect(texts("A\n---\n---\n\n---\nB")).toEqual(["A", "B"]);
    expect(bot("---")).toEqual([]);
  });

  it("keeps a list whole and does not cut inside a fence", () => {
    expect(texts("Try:\n\n- one\n- two\n---\nDone?")).toEqual(["Try:\n\n- one\n- two", "Done?"]);
    expect(bot("Before\n```md\n---\ninside\n```\nAfter")).toEqual([
      { kind: "prose", text: "Before" },
      { kind: "wide", text: "```md\n---\ninside\n```" },
      { kind: "prose", text: "After" },
    ]);
  });

  it("goes with wide blocks: bubble, block, bubble, cut, bubble", () => {
    const runs = bot("Intro\n```\ncode\n```\nOutro\n---\nQuestion?");
    expect(runs.map((run) => run.kind)).toEqual(["prose", "wide", "prose", "prose"]);
    expect(runs.map((run) => run.text)).toEqual(["Intro", "```\ncode\n```", "Outro", "Question?"]);
  });

  it("holds a last line of marker characters while streaming, so nothing flashes", () => {
    expect(texts("One.\n--")).toEqual(["One.\n--"]);
    expect(bot("One.\n--", true)).toEqual([{ kind: "prose", text: "One." }]);
    expect(bot("One.\n---", true)).toEqual([{ kind: "prose", text: "One." }]);
    expect(bot("One.\n-", true)).toEqual([{ kind: "prose", text: "One." }]);
    // The separator is complete with its newline; the next bubble is born with its first character.
    expect(bot("One.\n---\n", true)).toEqual([{ kind: "prose", text: "One." }]);
    expect(bot("One.\n---\nT", true)).toEqual([
      { kind: "prose", text: "One." },
      { kind: "prose", text: "T" },
    ]);
    // A line with words is never held, and neither is code that happens to be dashes.
    expect(bot("One.\n- item", true)).toEqual([{ kind: "prose", text: "One.\n- item" }]);
    expect(bot("```\n---", true)).toEqual([{ kind: "wide", text: "```\n---" }]);
  });

  it("does not hold anything outside a bot's chat", () => {
    expect(groupRuns("One.\n--", { streaming: true })).toEqual([{ kind: "prose", text: "One.\n--" }]);
  });
});

describe("joinBubbles", () => {
  it("joins the bubbles with a blank line, with no separator left", () => {
    expect(joinBubbles("One.\n---\nTwo:\n\n- a\n- b\n---\nThree?")).toBe("One.\n\nTwo:\n\n- a\n- b\n\nThree?");
  });

  it("drops empty bubbles and leaves fences whole", () => {
    expect(joinBubbles("---\nOne\n---\n---\n```\n---\n```\n---")).toBe("One\n\n```\n---\n```");
    expect(joinBubbles("No separator here.")).toBe("No separator here.");
  });

  // The same table as `bubbles_join_with_a_blank_line_outside_fences` in crew-core's blocks.rs.
  it("cuts only on hyphens from column 0, and a fence closes with its own character", () => {
    expect(joinBubbles("a\n***\nb\n  ---\nc\n|---|---|")).toBe("a\n***\nb\n  ---\nc\n|---|---|");
    expect(joinBubbles("One\n-----  \nTwo")).toBe("One\n\nTwo");
    expect(joinBubbles("~~~\n---\n```\n---\n~~~\n---\nafter")).toBe("~~~\n---\n```\n---\n~~~\n\nafter");
  });
});
