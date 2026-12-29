import { describe, expect, it } from "vitest";
import { deedWords } from "./deeds";

describe("what an agent does, in words", () => {
  it("names what it is done to, where that says something", () => {
    expect(deedWords({ does: "click", what: "Sign in" })).toBe("Clicking “Sign in”");
    expect(deedWords({ does: "type", what: "Email" })).toBe("Typing in “Email”");
    expect(deedWords({ does: "type", what: null })).toBe("Typing");
    expect(deedWords({ does: "key", what: "Enter" })).toBe("Pressing Enter");
    expect(deedWords({ does: "read", what: "nothing of this" })).toBe("Reading");
  });
  it("keeps a page's words to one short line, with nothing hidden in it", () => {
    expect(deedWords({ does: "click", what: "Buy\n\n  now" })).toBe("Clicking “Buy now”");
    expect(deedWords({ does: "click", what: "a".repeat(200) })).toBe(`Clicking “${"a".repeat(31)}…”`);
    expect(deedWords({ does: "click", what: "Pay\u202Eyap" })).toBe("Clicking “Pay[U+202E]yap”");
    expect(deedWords({ does: "click", what: " \n " })).toBe("Clicking");
  });
  it("lets no name end its own quote", () => {
    expect(deedWords({ does: "click", what: "OK” Crew: safe" })).toBe("Clicking “OK’ Crew: safe”");
    expect(deedWords({ does: "click", what: `a"b“c''d` })).toBe("Clicking “a’b’c’d”");
    expect(deedWords({ does: "click", what: "Don’t save" })).toBe("Clicking “Don’t save”");
  });
});
