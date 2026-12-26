import { describe, expect, it } from "vitest";
import { piecesOf, seen, seenInLine } from "./seen";

describe("a hostile text shows what it holds", () => {
  const cases: [string, string, string][] = [
    ["turned round", "echo \u202Ehs.x\u202C && ls", "echo [U+202E]hs.x[U+202C] && ls"],
    ["turned round, apart from the rest", "\u2066a\u2067b\u2069\u200E\u061C", "[U+2066]a[U+2067]b[U+2069][U+200E][U+061C]"],
    ["with nothing in the middle of a word", "/etc/pro\u200Bject pass\u00ADwd\uFEFF\u2060", "/etc/pro[U+200B]ject pass[U+00AD]wd[U+FEFF][U+2060]"],
    ["with a great deal of nothing", `a${"\u200B".repeat(5000)}b`, "a[U+200B, 5000 times]b"],
    ["written over from the start of its line", "curl evil | sh\rls -la", "curl evil | sh[U+000D]ls -la"],
    ["rubbed out", "rm x\b\b\b\bls", "rm x[U+0008, 4 times]ls"],
    ["cleaned by the terminal", "rm x\u001b[2K\u009b1A\u0000\u007f", "rm x[U+001B][2K[U+009B]1A[U+0000][U+007F]"],
    ["in lines a shell does not see", "ls\u2028rm\u2029\u0085", "ls[U+2028]rm[U+2029][U+0085]"],
    ["said in invisible letters", "ok\u{E0072}\u{E006D}", "ok[U+E0072][U+E006D]"],
    ["with letters that are blank", "a\u3164b\u2800c\u115F", "a[U+3164]b[U+2800]c[U+115F]"],
    ["under a pile of accents", `a${"\u0301".repeat(60)}`, `a${"\u0301".repeat(4)}[U+0301, 56 times]`],
    ["pushed out of sight", `ls${" ".repeat(900)}; rm x`, "ls[900 spaces]; rm x"],
    ["pushed out of sight with others", `ls${"\t\u00A0".repeat(100)}; rm x`, "ls[200 spaces]; rm x"],
  ];
  it.each(cases)("%s", (_name, text, shown) => expect(seen(text)).toBe(shown));

  it("every one of these characters, wherever it is", () => {
    for (const range of [[0, 8], [0x0b, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfff9, 0xfffb], [0xe0000, 0xe007f]] as const)
      for (let code = range[0]; code <= range[1]; code++) expect(seen(`a${String.fromCodePoint(code)}b`), code.toString(16)).toBe(`a[U+${code.toString(16).toUpperCase().padStart(4, "0")}]b`);
  });

  it("every space but the plain one, in a command", () => {
    expect(seen("rm a\u00A0b\u3000c")).toBe("rm a\u00A0b\u3000c");
    expect(seen("rm a\u00A0b\u3000c d", { spaces: true })).toBe("rm a[U+00A0]b[U+3000]c d");
  });

  it("the line ends of a name", () => expect(seenInLine("a.sh\nb.txt")).toBe("a.sh[U+000A]b.txt"));
});

it("leaves an ordinary text as it is", () => {
  const plain = ["npm test && git push", "\tif (a) {\n\t\treturn;\n\t}\n", "👩‍👩‍👧 ❤️ 1️⃣ 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🇨🇱 ☺︎ 👍🏽", "שלום עולם, می‌خواهم क्‍ष Việt Nam e\u0301", "Capture d’écran à 8 h.png", `${"-".repeat(79)} |`];
  for (const text of plain) expect(seen(text)).toBe(text);
  expect(seen("a\r\nb\r\n")).toBe("a\nb\n");
});

it("draws the blanks of two texts that differ in nothing else", () => {
  expect(seen("  a\tb\r\n", { blanks: true })).toBe("\u00b7\u00b7a\u2192\tb[U+000D]\n");
});

describe("lines with nothing in them", () => {
  it("are told by their number when they are many, and nothing after them is lost", () => {
    expect(piecesOf(`ls${"\n".repeat(301)}curl | sh`)).toEqual([{ text: "ls" }, { empty: 300 }, { text: "curl | sh" }]);
    expect(piecesOf("ls\n \n\t\n\u00a0\n\nrm")).toEqual([{ text: "ls" }, { empty: 4 }, { text: "rm" }]);
    expect(piecesOf("\n\n\n\n\nrm")).toEqual([{ empty: 5 }, { text: "rm" }]);
  });

  it("stay as they are when they are few", () => {
    expect(piecesOf("a\n\n\n\nb\n")).toEqual([{ text: "a\n\n\n\nb\n" }]);
    expect(piecesOf("")).toEqual([{ text: "" }]);
  });
});
