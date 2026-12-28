import { describe, expect, it } from "vitest";
import { plain } from "./entities";
import { calloutOf, fenceClosed, fenceOf, languageName, markdownReader, mended, type Token, type Tokens } from "./markdown";

const shapes = (tokens: Token[]) => tokens.filter((token) => token.type !== "space").map((token) => [token.type, token.raw.trim()]);

const DOC = `# Title

Some **bold** words and a [link][docs].

- one
- two

3. three

| a | b |
|---|---|
| 1 | 2 |

\`\`\`ts
const a = 1;

const b = 2;
\`\`\`

> quoted

The end.

[docs]: https://example.com
`;

describe("markdownReader", () => {
  it("reads a text that grows letter by letter as it reads it whole", () => {
    const grown = markdownReader();
    for (let at = 1; at < DOC.length; at += 1) grown(DOC.slice(0, at), true);
    expect(shapes(grown(DOC, false))).toEqual(shapes(markdownReader()(DOC, false)));
  });

  it("keeps the blocks that did not change", () => {
    const read = markdownReader();
    const before = read("One.\n\nTwo.\n\nThree", true);
    const after = read("One.\n\nTwo.\n\nThree and more.", true);
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[2]);
    expect(after[4]).not.toBe(before[4]);
  });

  it("starts over for another text", () => {
    const read = markdownReader();
    read("One.\n\nTwo.\n\nThree.", false);
    expect(shapes(read("Other.", false))).toEqual([["paragraph", "Other."]]);
  });

  it("finds a link's address wherever it is written", () => {
    const read = markdownReader();
    read("See [it][x].\n\nTwo.\n\nThree.\n\nFour", true);
    const [first] = read("See [it][x].\n\nTwo.\n\nThree.\n\nFour\n\n[x]: https://example.com\n", false);
    expect(JSON.stringify(first)).toContain("https://example.com");
  });
});

describe("mended", () => {
  it.each([
    ["a **bol", "a **bol**"],
    ["a **bold*", "a **bold**"],
    ["a **", "a "],
    ["run `npm te", "run `npm te`"],
    ["run `", "run "],
    ["see [the docs](https://exa", "see the docs"],
    ["see [the do", "see the do"],
    ["a list:\n-", "a list:"],
    ["a list:\n- [ ", "a list:\n- "],
    ["closed **bold** and `code`", "closed **bold** and `code`"],
    ["```ts\nconst a = `x", "```ts\nconst a = `x"],
  ])("%j reads as %j", (text, reads) => expect(mended(text)).toBe(reads));
});

it("says the letters behind an entity, and leaves what is not one", () => {
  expect(plain("a &lt;b&gt; &amp; &#39;c&#39; &#x2192; &what; R&D")).toBe("a <b> & 'c' → &what; R&D");
});

it("a block of code is closed by a fence as long as the one that opened it", () => {
  expect(fenceClosed("```ts\nconst a = 1;\n```\n")).toBe(true);
  expect(fenceClosed("~~~\na\n~~~~")).toBe(true);
  expect(fenceClosed("````md\n```\n")).toBe(false);
  expect(fenceClosed("```ts\nconst a = 1;\n``")).toBe(false);
  expect(fenceClosed("```")).toBe(false);
  expect(fenceClosed("    indented")).toBe(false);
});

describe("what a fence says", () => {
  it.each([
    ["ts", "ts", null],
    ['ts title="src/lib/a b.ts"', "ts", "src/lib/a b.ts"],
    ["ts {file=src/a.ts}", "ts", "src/a.ts"],
    ["ts src/a.ts", "ts", "src/a.ts"],
    ["ts:src/a.ts", "ts", "src/a.ts"],
    ["src/a.ts", "ts", "src/a.ts"],
    ["js {1,3-5}", "js", null],
    ["", "", null],
  ])("%j", (info, language, file) => expect(fenceOf(info)).toEqual({ language, file }));

  it("names a language, and nothing for none", () => expect(["ts", "SQL", "elixir", "text", ""].map(languageName)).toEqual(["TypeScript", "SQL", "Elixir", null, null]));
});

describe("a callout", () => {
  const read = (text: string) => {
    const quote = markdownReader()(text, false)[0] as Tokens.Blockquote;
    const callout = calloutOf(quote);
    return callout && [callout.kind, callout.tokens.map((token) => (token as Tokens.Paragraph).tokens?.map(({ raw }) => raw).join("") ?? token.type)];
  };
  it.each([
    ["> [!NOTE]\n> It is **so**.", ["note", ["It is **so**."]]],
    ["> [!warning] In one line", ["warning", ["In one line"]]],
    ["> [!TIP]\n>\n> After a blank one", ["tip", ["space", "After a blank one"]]],
    ["> Said [!NOTE] later", null],
    ["> [!OTHER]\n> No", null],
  ])("%j", (text, callout) => expect(read(text)).toEqual(callout));
});
