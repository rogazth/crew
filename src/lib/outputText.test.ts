import { describe, expect, it } from "vitest";
import { inked, OutputReader, type Span } from "./outputText";

const words = (spans: Span[]) => spans.map((span) => span.text).join("");
/** Every line there is after the pieces, the unfinished one last. */
function read(...pieces: string[]) {
  const reader = new OutputReader();
  const lines: string[] = [];
  let open = "";
  for (const piece of pieces) {
    const said = reader.read(piece);
    lines.push(...said.lines.map(words));
    open = words(said.open);
  }
  return [...lines, open];
}
const inks = (text: string) => new OutputReader().read(text).open.map(({ text: said, ink, bold }) => [said, ink, ...(bold ? ["bold"] : [])]);

describe("lines", () => {
  it("ends them with either kind of end, and keeps the one that goes on", () => {
    expect(read("one\r\ntwo\n\nthr", "ee")).toEqual(["one", "two", "", "three"]);
  });

  it("writes a line again from a carriage return, and not from the one that ends it", () => {
    expect(read("10%\r20%\r100%\r\ndone")).toEqual(["100%", "done"]);
    expect(read("10%\r")).toEqual(["10%"]);
    expect(read("10%\r", "\nnext")).toEqual(["10%", "next"]);
  });

  it("does the same for a spinner that goes back with an escape", () => {
    expect(read("\x1b[2K\x1b[1G- wait", "\x1b[2K\x1b[1G\\ wait", "\x1b[2K\x1b[1Gready\n")).toEqual(["ready", ""]);
  });

  it("drops what moves the cursor, clears, or names the window", () => {
    expect(read("\x1b[2J\x1b[H\x1b]0;title\x07\x1b[3Aa\x1b[?25lb\x1b(B\x07c")).toEqual(["abc"]);
    expect(read("\x1b]8;;http://a.b\x1b\\link\x1b]8;;\x1b\\")).toEqual(["link"]);
  });

  it("waits for an escape cut in two", () => {
    expect(read("a\x1b", "[31", "mb\x1b]0;ti", "tle\x07c")).toEqual(["abc"]);
  });

  it("takes back a letter with a backspace", () => {
    expect(read("abc\b\bd")).toEqual(["ad"]);
  });

  it("cuts a line that never ends", () => {
    const lines = read(...Array.from({ length: 10 }, () => ".".repeat(1000)));
    expect(lines.length).toBe(3);
    expect(lines.join("").length).toBe(10_000);
    expect(read("x".repeat(9000)).map((line) => line.length)).toEqual([4000, 4000, 1000]);
  });
});

describe("colours", () => {
  it("reads them as the window's inks", () => {
    expect(inks("a\x1b[31mb\x1b[34mc\x1b[32md\x1b[90me\x1b[39mf")).toEqual([
      ["a", "plain"],
      ["b", "bad"],
      ["c", "info"],
      ["d", "strong"],
      ["e", "dim"],
      ["f", "plain"],
    ]);
  });

  it("knows bold and dim, and leaves them", () => {
    expect(inks("\x1b[1;31ma\x1b[22mb\x1b[2mc\x1b[0md")).toEqual([
      ["a", "bad", "bold"],
      ["b", "bad"],
      ["c", "dim"],
      ["d", "plain"],
    ]);
  });

  it("finds the nearest of the many, and passes over a ground", () => {
    expect(inks("\x1b[38;5;196ma\x1b[38;2;80;160;250mb\x1b[38;5;240mc\x1b[0;48;5;196md\x1b[48;2;1;2;3;32me")).toEqual([
      ["a", "bad"],
      ["b", "info"],
      ["c", "dim"],
      ["d", "plain"],
      ["e", "strong"],
    ]);
  });
});

describe("a whole output", () => {
  it("is as it is when there is nothing to obey in it", () => {
    const long = `${"x".repeat(9000)}\n\tend`;
    expect(inked(long)).toEqual([{ text: long, ink: "plain", bold: false }]);
  });

  it("is a few stretches, whatever its lines", () => {
    expect(inked("ls\n\x1b[31mone\ntwo\x1b[0m\n50%\r100%").map(({ text, ink }) => [text, ink])).toEqual([
      ["ls\n", "plain"],
      ["one\ntwo\n", "bad"],
      ["100%", "plain"],
    ]);
  });
});
