import { expect, it } from "vitest";
import { isLongPaste, pasteName, quotesOf, withExtras, type Extra } from "./extras";

const quote = (text: string): Extra => ({ id: text, kind: "quote", text });
const paste = (text: string): Extra => ({ id: text, kind: "paste", text });

it("takes for long what has many lines or many letters", () => {
  expect(isLongPaste("a\n".repeat(29))).toBe(false);
  expect(isLongPaste("a\n".repeat(30))).toBe(true);
  expect(isLongPaste("a".repeat(2_999))).toBe(false);
  expect(isLongPaste("a".repeat(3_000))).toBe(true);
  expect(pasteName(paste("a\n".repeat(200)))).toBe("Pasted text, 200 lines");
  expect(pasteName(paste("a".repeat(3_400)))).toBe("Pasted text, 3,400 characters");
});

it("sends quotes, then the words, then what was pasted whole", () => {
  const sent = withExtras("@Ana why?", [{ id: "1", name: "Ana", at: 0 }], [quote("one\n\ntwo"), paste("  x\ny\n"), quote("three")]);
  expect(sent.text).toBe("> one\n>\n> two\n\n> three\n\n@Ana why?\n\n  x\ny");
  expect(sent.text.slice(sent.named[0]!.at)).toMatch(/^@Ana/);
  expect(quotesOf(sent.text)).toEqual({ quotes: ["one\n\ntwo", "three"], rest: "@Ana why?\n\n  x\ny" });
});

it("leaves a command first", () => {
  expect(withExtras("/review this", [], [quote("one")]).text).toBe("/review this\n\n> one");
});

it("does not take for a quote what is not one", () => {
  for (const text of ["hello\n> no", ">>> print(1)", "> npm run build\nran fine"]) expect(quotesOf(text)).toEqual({ quotes: [], rest: text });
});
