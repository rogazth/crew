import { describe, expect, it } from "vitest";
import { crewIdOf, crewLink, plainMentions, splitCrewLinks } from "./crewRefs";

describe("crewLink", () => {
  it("is a markdown link to the id", () => {
    expect(crewLink("Lead", "661eedd8-1")).toBe("[@Lead](crew:661eedd8-1)");
  });

  it("puts an id with spaces or parentheses in angle brackets", () => {
    expect(crewLink("t", "/my repo/t")).toBe("[@t](<crew:/my repo/t>)");
    expect(crewLink("t", "/r/a(1)")).toBe("[@t](<crew:/r/a(1)>)");
  });
});

describe("splitCrewLinks", () => {
  it("cuts the text into its runs and its links", () => {
    expect(splitCrewLinks("ask [@Lead](crew:b-1) and [@a \\[b\\]](<crew:/x y>) now")).toEqual([
      { kind: "text", text: "ask " },
      { kind: "ref", name: "Lead", id: "b-1", raw: "[@Lead](crew:b-1)" },
      { kind: "text", text: " and " },
      { kind: "ref", name: "a [b]", id: "/x y", raw: "[@a \\[b\\]](<crew:/x y>)" },
      { kind: "text", text: " now" },
    ]);
  });

  it("leaves other links, and links with no at sign, alone", () => {
    const text = "[docs](https://x.y) [Lead](crew:b-1) [@Lead](https://x.y)";
    expect(splitCrewLinks(text)).toEqual([{ kind: "text", text }]);
  });
});

describe("plainMentions", () => {
  it("shows each link as the `@Name` it names, never raw markdown", () => {
    expect(plainMentions("see [@Lead](crew:b-1), [@a \\[b\\]](crew:s-2).")).toBe("see @Lead, @a [b].");
  });

  it("leaves text with no link as it is", () => {
    expect(plainMentions("hola @Lead [x](y)")).toBe("hola @Lead [x](y)");
  });
});

describe("crewIdOf", () => {
  it("reads the id of a crew target and nothing else", () => {
    expect(crewIdOf("crew:b-1")).toBe("b-1");
    expect(crewIdOf("crew:")).toBeNull();
    expect(crewIdOf("https://crew:1")).toBeNull();
    expect(crewIdOf(undefined)).toBeNull();
  });
});
