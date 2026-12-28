import { describe, expect, it, vi } from "vitest";
import type { SearchHit } from "../../lib/protocol";
import type { SearchRow } from "../../lib/searchRows";
import { LEAST, place, toldBy, whenOf } from "./geometry";

// There is no canvas here: every letter is as wide.
vi.mock("../../kit/textWidth", () => ({ textWidth: (text: string) => text.length * 7 }));

const AT = new Date(2026, 0, 5, 12).getTime();
const hit = (snippet: string, role: SearchHit["role"] = "assistant"): SearchHit => ({ sessionId: "a", sessionName: "a", pos: 1, id: "a1", role, at: AT, snippet });
const chat = (key: string) => ({ is: "chat", key, chat: key, last: AT }) as SearchRow;
const said = (key: string, letters: number) => ({ is: "said", key, hit: hit("word ".repeat(letters / 5)), last: AT }) as SearchRow;
const file = (key: string, lines: number) => ({ is: "file", key, file: { path: `/w/${key}`, folder: "", lines: Array(lines).fill({}) } }) as unknown as SearchRow;
const line = (key: string) => ({ is: "line", key, line: { line: 1, preview: "const a", previewStart: 0, ranges: [] } }) as unknown as SearchRow;
const head = (key: string) => ({ is: "head", key, text: key }) as SearchRow;

describe("where the rows are", () => {
  it("puts them one under another, inside of the card of what they belong to", () => {
    const rows = [head("Messages"), chat("a"), said("a1", 20), said("a2", 20), chat("b"), said("b1", 20), head("Files"), file("x", 1), line("x1")];
    const { tops, heights, cards } = place(rows, 720);
    rows.forEach((_, at) => expect(tops[at + 1]).toBeGreaterThanOrEqual(tops[at]! + heights[at]!));
    expect(cards.map(({ key }) => key)).toEqual(["a", "b", "x"]);
    cards.forEach(({ top }, at) => at > 0 && expect(top).toBeGreaterThan(cards[at - 1]!.top + cards[at - 1]!.height));
    const [a] = cards;
    expect(tops[1]).toBeGreaterThan(a!.top);
    expect(tops[3]! + heights[3]!).toBeLessThan(a!.top + a!.height);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(LEAST);
  });
  it("has one card for files in a row that only have the name", () => {
    expect(place([file("x", 0), file("y", 0), file("z", 1), line("z1"), file("w", 0)], 720).cards.map(({ key }) => key)).toEqual(["x", "z", "w"]);
  });
  it("gives a text the lines it takes, up to two, and three where it is narrow", () => {
    const lines = (letters: number, wide: number) => place([chat("a"), said("a1", letters)], wide).lines[1];
    expect([lines(20, 720), lines(100, 720), lines(900, 720), lines(900, 320)]).toEqual([1, 2, 2, 3]);
  });
  it("is nothing for nothing", () => expect(place([], 720).cards).toEqual([]));
});

it("says who said it, and the hour only on the day that is over it", () => {
  expect(toldBy(hit("hello", "user")).you).toBe("You: ");
  expect(toldBy(hit("hello")).you).toBe("");
  expect(whenOf(AT - 1000, AT)).toMatch(/\d:\d\d/);
  expect(whenOf(AT - 3 * 86_400_000, AT)).not.toMatch(/\d:\d\d/);
});
