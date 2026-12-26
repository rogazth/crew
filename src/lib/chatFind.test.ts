import { describe, expect, it } from "vitest";
import { beside, finderOf, holderOf, mayHide, nearest, phrasesOf, runsTogether, withNewest } from "./chatFind";

const marked = (text: string, query: string) => finderOf(phrasesOf(query))(text).map(([from, to]) => text.slice(from, to));

describe("phrasesOf", () => {
  it("reads words as the index does: letters and digits, folded, and in a row between two spaces", () => {
    expect(phrasesOf("  Canción  src/lib/x.ts don't foo_bar ")).toEqual([["cancion"], ["src", "lib", "x", "ts"], ["don", "t"], ["foo", "bar"]]);
  });

  it("has nothing for punctuation alone", () => {
    expect(phrasesOf("-- ( ) →")).toEqual([]);
  });
});

describe("finderOf", () => {
  it("marks what was typed of the last word, and the words before it only whole", () => {
    expect(marked("The sidebar is sticky", "the side")).toEqual(["The", "side"]);
    expect(marked("sidebar side", "side bar")).toEqual(["side"]);
  });

  it("never starts inside a word", () => {
    expect(marked("rebar and bar", "bar")).toEqual(["bar"]);
  });

  it("ignores case and accents, and keeps the original text's places", () => {
    expect(marked("La CANCIÓN de ayer, cancio\u0301n", "cancion")).toEqual(["CANCIÓN", "cancio\u0301n"]);
    expect(marked("🚀 İstanbul 🚀 deploy", "istanbul dep")).toEqual(["İstanbul", "dep"]);
  });

  it("marks words in a row as one, whatever is between them, and not apart", () => {
    expect(marked("see src/lib/x.tsx, and lib", "src/lib/x.ts")).toEqual(["src/lib/x.ts"]);
    expect(marked("I don’t know, don quixote", "don't")).toEqual(["don’t"]);
    expect(marked("find_terms", "terms")).toEqual(["terms"]);
  });

  it("makes one mark of those that overlap", () => {
    expect(marked("deploy deployment", "deploy dep")).toEqual(["deploy", "dep"]);
  });
});

it("holderOf wants every word, wherever it is", () => {
  expect(holderOf(phrasesOf("foo ba"))("the bar is after foo")).toBe(true);
  expect(holderOf(phrasesOf("foo ba"))("the bars are after food")).toBe(false);
  expect(holderOf(phrasesOf("foo ba"))("the bar")).toBe(false);
  expect(holderOf([])("the bar")).toBe(false);
});

describe("mayHide", () => {
  it("tells what Markdown may not draw", () => {
    expect(mayHide("see [the notes](https://\ue000acme\ue001.dev/x)")).toBe(true);
    expect(mayHide("…example.com/\ue000acme\ue001) and more")).toBe(true);
    expect(mayHide("```\ue000ts\ue001\nconst a")).toBe(true);
    expect(mayHide("<!-- a \ue000note\ue001 -->")).toBe(true);
  });

  it("asks nothing of what is plainly there", () => {
    expect(mayHide("…the \ue000acme\ue001 file at src/\ue000acme\ue001.ts")).toBe(false);
    expect(mayHide("[\ue000acme\ue001](https://\ue000acme\ue001.dev)")).toBe(false);
  });
});

it("starts at the nearest above, and goes around in order", () => {
  expect(nearest([2, 5, 9], 7)).toBe(5);
  expect(nearest([5, 9], 3)).toBe(5);
  expect(nearest([], 3)).toBeNull();
  expect(beside([2, 5, 9], 5, 1)).toBe(9);
  expect(beside([2, 5, 9], 9, 1)).toBe(2);
  expect(beside([2, 5, 9], 2, -1)).toBe(9);
  expect(beside([2, 9], 5, -1)).toBe(2);
});

it("puts the newest over the ones held", () => {
  expect(withNewest([1, 4, 8, 9], [10, 8], false)).toEqual([1, 4, 8, 10]);
  expect(withNewest([1, 4], [6, 4], true)).toEqual([4, 6]);
});

describe("what is pasted, and what is written without spaces", () => {
  it("looks for no more than the start of a long paste", () => {
    expect(phrasesOf("a".repeat(40_000))[0]![0]).toHaveLength(300);
    const many = "ab ".repeat(20_000);
    expect(phrasesOf(many).length).toBeLessThanOrEqual(100);
    expect(holderOf(phrasesOf(many))("ab")).toBe(true);
  });

  it("finds a word inside a run that has no spaces", () => {
    expect(holderOf(phrasesOf("世界"))("你好世界")).toBe(true);
    expect(finderOf(phrasesOf("世界"))("你好世界。")).toEqual([[2, 4]]);
    expect(holderOf(phrasesOf("好 世界"))("你好世界")).toBe(true);
    expect(runsTogether("hello")).toBe(false);
    expect(holderOf(phrasesOf("orld"))("world")).toBe(false);
  });
});
