import { describe, expect, it } from "vitest";
import { closeText, indentIn, isBinary, openText, stampOf } from "./fileText";

const again = (raw: string) => {
  const { text, ...shape } = openText(raw);
  return closeText(text.split(shape.end), shape);
};

describe("a file's text", () => {
  it("goes back as it came, byte for byte", () => {
    for (const raw of ["", "a", "a\n", "a\nb", "a\r\nb\r\n", "a\r\nb", "\u{feff}a\r\nb\r\n", "\u{feff}", "a\r\nb\nc\r\n", "a\rb\r", "a\r\rb\n", "\ta\n\n\n", "\r\n", "\r", "\n\r", "a\r\n\r\nb\r"]) expect(again(raw), JSON.stringify(raw)).toBe(raw);
  });
  it("knows what ends its lines", () => {
    expect(openText("a\r\nb\r\n").end).toBe("\r\n");
    expect(openText("\r\n\r\n").end).toBe("\r\n");
    expect(openText("a\r\nb\n").end).toBe("\n");
    expect(openText("a\n\r\n").end).toBe("\n");
    expect(openText("a\rb").end).toBe("\r");
    expect(openText("a\r\nb\r").end).toBe("\n");
  });
  it("stamps a text as crewd does", () => {
    // The same ones as in crates/crew-core/src/files/write/tests.rs.
    expect(stampOf("")).toBe("0:wvjl67o803");
    expect(stampOf("one\n")).toBe("4:19f4hnpm07j");
    expect(stampOf("\u{feff}é 世界 😀\r\n")).toBe("10:1yiblti47xb");
    expect(stampOf("x".repeat(5000))).toBe("5000:ymivxkut0y");
  });
  it("tells what is not text", () => {
    expect(isBinary("PK\0\0")).toBe(true);
    expect(isBinary("words")).toBe(false);
  });
  it("indents as the file does", () => {
    expect(indentIn("a {\n    b\n    c {\n        d\n    }\n}")).toBe("    ");
    expect(indentIn("a:\n\tb\n")).toBe("\t");
    expect(indentIn("a\nb")).toBe("  ");
    // The star of a comment is one space in.
    expect(indentIn("/**\n * a\n */\nb {\n  c\n}")).toBe("  ");
  });
});
