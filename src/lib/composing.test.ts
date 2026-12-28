import { describe, expect, it } from "vitest";
import { askedAt, askedOf, canName, closest, commandsFor, filesIn, follow, named, namesIn, unlinked, withLinks } from "./composing";
import type { CommandEntry } from "./protocol";

const people = [
  { id: "1", name: "Lead" },
  { id: "2", name: "Lead two" },
  { id: "3", name: "Árbol" },
];
const at = (text: string) => askedAt(text.replace("|", ""), text.indexOf("|"), people);

describe("what is asked at the caret", () => {
  it("is a word after a slash that opens one", () => {
    expect(at("/com|pact now")).toEqual({ sign: "/", start: 0, end: 8, query: "com" });
    expect(at("use /wri|")).toMatchObject({ start: 4, query: "wri" });
    expect(at("src/lib|")).toBeNull();
    expect(at("/usr/bin|")).toBeNull();
    expect(at("/compact |")).toBeNull();
  });

  it("is a name after an at sign, spaces and all, until it is whole", () => {
    expect(at("ask @Le|")).toEqual({ sign: "@", start: 4, end: 7, query: "Le" });
    expect(at("ask @Lead t|")).toMatchObject({ query: "Lead t" });
    expect(at("ask @Lead |")).toBeNull();
    expect(at("me@mail.com|")).toBeNull();
    expect(at("ask @\nLe|")).toBeNull();
  });
});

describe("names", () => {
  it("go to the agent as links, the longest one first", () => {
    expect(withLinks("ask @Lead two and @Lead, not @Leader or me@Lead", people)).toBe("ask [@Lead two](crew:2) and [@Lead](crew:1), not @Leader or me@Lead");
    expect(namesIn("@Lead/src", people)).toEqual([]);
  });

  it("are found by how their words start, whatever the accents", () => {
    expect(named("two", people, 5).map(({ id }) => id)).toEqual(["2"]);
    expect(named("arb", people, 5).map(({ id }) => id)).toEqual(["3"]);
    expect(named("ead", people, 5)).toEqual([]);
    expect(named("Lead ", people, 5).map(({ id }) => id)).toEqual(["2"]);
    expect(named("", people, 2)).toHaveLength(2);
  });
});

describe("two with one name", () => {
  const twins = [
    { id: "a", name: "New session" },
    { id: "b", name: "New session" },
  ];
  const second = { id: "b", name: "New session", at: 4 };

  it("the one that was picked is the one that is meant, whatever is written around it", () => {
    expect(withLinks("ask @New session now", twins, [second])).toBe("ask [@New session](crew:b) now");
    const moved = follow([second], "ask @New session now", "please ask @New session now");
    expect(withLinks("please ask @New session now", twins, moved)).toBe("please ask [@New session](crew:b) now");
    // Which of the two, nobody said.
    expect(withLinks("ask @New session now", twins)).toBe("ask @New session now");
  });

  it("one that is taken out takes only itself with it", () => {
    const both = [{ ...second, id: "a", at: 0 }, { ...second, at: 13 }];
    const [before, after] = ["@New session @New session", "@New session"];
    expect(follow(both, before, after, 0)).toEqual([{ ...second, at: 0 }]);
    expect(follow(both, before, after, 12)).toEqual([{ ...second, id: "a", at: 0 }]);
    expect(follow([second], "ask @New session", "ask @New sesion", 11)).toEqual([]);
    expect(follow([second], "ask @New session", "ask @New sessions", 17)).toEqual([second]);
    expect(withLinks("ask @New sessions", twins, [second])).toBe("ask @New sessions");
  });

  it("a new name since is no matter, and one that is gone is only words", () => {
    expect(withLinks("ask @New session", [{ id: "b", name: "Heron" }], [second])).toBe("ask [@New session](crew:b)");
    expect(withLinks("ask @New session", [twins[0]!], [second])).toBe("ask @New session");
  });

  it("what was sent can be written again", () => {
    const sent = "ask [@New session](crew:b) and [@a \\[b\\]](<crew:/x y>)";
    expect(unlinked(sent)).toEqual({ text: "ask @New session and @a [b]", named: [second, { id: "/x y", name: "a [b]", at: 21 }] });
    expect(withLinks("ask @New session and @a [b]", [...twins, { id: "/x y", name: "z" }], unlinked(sent).named)).toBe(sent);
  });
});

it("keeps the closest of many", () => {
  const files = ["src/app.ts", "docs/map.md", "src/app.test.ts", "readme.md"];
  expect(closest("app", files, (file) => file, 2)).toHaveLength(2);
  expect(closest("app", files, (file) => file, 2)).not.toContain("readme.md");
});

describe("commands and skills", () => {
  const entries: CommandEntry[] = [
    { name: "model", description: "", kind: "crew" },
    { name: "reload", description: "", kind: "crew" },
    { name: "compact", description: "", kind: "command" },
    { name: "context", description: "", kind: "command", place: "hidden" },
    { name: "builtin", description: "", kind: "skill", place: "more" },
    { name: "writing", description: "", kind: "skill", aliases: ["prose"] },
  ];
  const names = (query: string, first: boolean) => commandsFor(entries, query, first).map(({ name }) => name);

  it("offer a command only as the first word, and what came with the CLI last", () => {
    expect(names("", true)).toEqual(["reload", "compact", "writing", "builtin"]);
    expect(names("", false)).toEqual(["writing", "builtin"]);
    expect(names("prose", false)).toEqual(["writing"]);
  });

  it("leave out what the composer has a control for, whoever would run it", () => {
    const own: CommandEntry[] = ["model", "permissions", "effort"].map((name) => ({ name, description: "", kind: "command" }));
    expect(commandsFor([...entries, ...own], "", true).map(({ name }) => name)).toEqual(["reload", "compact", "writing", "builtin"]);
    expect(names("mod", true)).toEqual([]);
    expect(askedOf("/permissions", own)).toEqual({ command: "permissions" });
  });

  it("offer a bot its skills, and nothing where it has none", () => {
    const own: CommandEntry[] = ["model", "effort", "access", "fast"].map((name) => ({ name, description: "", kind: "crew" }));
    expect(commandsFor(own, "", true)).toEqual([]);
    expect(commandsFor([...own, { name: "writing", description: "", kind: "skill" }], "", true).map(({ name }) => name)).toEqual(["writing"]);
  });

  it("let one that is not offered be sent once it is whole", () => {
    expect(names("context", true)).toEqual([]);
  });

  it("are told apart from the words of a message", () => {
    expect(askedOf("/compact and use /writing, then /writing.", entries)).toEqual({ command: "compact", skills: ["writing"] });
    expect(askedOf("please /compact, /model or /other", entries)).toEqual({});
  });
});

it("tells a file that is named from a word with an at sign", () => {
  expect(filesIn("see @src/a.ts, @readme.md. and @.env").map(({ path }) => path)).toEqual(["src/a.ts", "readme.md", ".env"]);
  expect(filesIn("ask @someone, me@mail.com or @Lead two")).toEqual([]);
  expect(canName("src/a.ts")).toBe(true);
  expect(canName("my notes/a.ts")).toBe(false);
  expect(canName("año.md")).toBe(false);
});
