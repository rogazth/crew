import { describe, expect, it } from "vitest";
import {
  agentRuns,
  completeAgentMention,
  linkMentions,
  mentionedAgents,
  nameMentionAt,
  searchAgents,
  searchTrees,
  splitAgentNote,
} from "./agentMentions";
import type { Session } from "./types";

const session = (id: string, name: string, kind: Session["kind"], updatedAt: number) =>
  ({ id, name, kind, provider: "claude", status: "idle", updatedAt }) as Session;

const AGENTS = [
  session("s-1", "Menciones de bots", "terminal", 3),
  session("s-2", "Menciones", "terminal", 1),
  session("b-1", "Lead", "bot", 2),
];

describe("searchAgents", () => {
  it("lists the most recently active first, and matches names once typed", () => {
    expect(searchAgents("", AGENTS).map((a) => a.id)).toEqual(["s-1", "b-1", "s-2"]);
    expect(searchAgents("lead", AGENTS).map((a) => a.id)).toEqual(["b-1"]);
  });

  it("matches the starts of the name's words, not letters scattered through it", () => {
    expect(searchAgents("de", AGENTS).map((a) => a.id)).toEqual(["s-1"]);
    expect(searchAgents("ead", AGENTS)).toEqual([]);
    expect(searchAgents("bots", AGENTS).map((a) => a.id)).toEqual(["s-1"]);
  });

  it("puts the names that start with what is typed first", () => {
    const named = [session("x", "Notas de Lead", "terminal", 9), ...AGENTS];
    expect(searchAgents("lea", named).map((a) => a.id)).toEqual(["b-1", "x"]);
  });

  it("reads words with spaces as the starts of the name's words, in order", () => {
    expect(searchAgents("menciones de", AGENTS).map((a) => a.id)).toEqual(["s-1"]);
    expect(searchAgents("Menc bo", AGENTS).map((a) => a.id)).toEqual(["s-1"]);
    expect(searchAgents("bots menciones", AGENTS)).toEqual([]);
  });

  it("takes a space after the last word to mean the name goes on", () => {
    expect(searchAgents("menciones ", AGENTS).map((a) => a.id)).toEqual(["s-1"]);
    expect(searchAgents("lead ", AGENTS)).toEqual([]);
  });
});

describe("searchTrees", () => {
  it("matches a worktree's name as the agents' are", () => {
    const trees = [{ name: "main", path: "/r" }, { name: "feat/web", path: "/r/w" }];
    expect(searchTrees("web", trees).map((t) => t.path)).toEqual(["/r/w"]);
    expect(searchTrees("", trees, 1)).toHaveLength(1);
  });
});

describe("nameMentionAt", () => {
  it("reads past the spaces of a name being typed", () => {
    expect(nameMentionAt("ask @Menciones de", 17, AGENTS)).toEqual({ start: 4, end: 17, query: "Menciones de" });
  });

  it("stops at a new line, an `@` inside a word and a space right after the `@`", () => {
    expect(nameMentionAt("@Lead\nnow", 9, AGENTS)).toBeNull();
    expect(nameMentionAt("me@mail", 7, AGENTS)).toBeNull();
    expect(nameMentionAt("@ hi", 4, AGENTS)).toBeNull();
  });

  it("is done once a whole name has a space after it, and open again when more is typed", () => {
    expect(nameMentionAt("@Lead", 5, AGENTS)?.query).toBe("Lead");
    expect(nameMentionAt("@Lead ", 6, AGENTS)).toBeNull();
    expect(nameMentionAt("@Menciones d", 12, AGENTS)?.query).toBe("Menciones d");
  });
});

describe("completeAgentMention", () => {
  it("puts the whole name in, spaces and all, and the caret after it", () => {
    expect(completeAgentMention("ask @me now", { start: 4, end: 7 }, AGENTS[0]!)).toEqual({ text: "ask @Menciones de bots  now", cursor: 23 });
  });
});

describe("agentRuns", () => {
  it("takes the longest name that ends where a word does", () => {
    const runs = agentRuns("@Menciones de bots y @Menciones. @Leader", AGENTS);
    expect(runs.map((run) => run.agent.id)).toEqual(["s-1", "s-2"]);
    expect(runs[0]).toMatchObject({ from: 0, to: 18 });
  });

  it("leaves a path that starts with a name to the files", () => {
    expect(agentRuns("@Lead/notes.md @Lead.md @Lead", AGENTS).map((run) => run.from)).toEqual([24]);
  });

  it("reads the old `#` only when asked to", () => {
    expect(agentRuns("#Lead", AGENTS)).toEqual([]);
    expect(agentRuns("#Lead", AGENTS, "@#")).toHaveLength(1);
  });
});

describe("mentionedAgents", () => {
  it("names each agent once, in order", () => {
    expect(mentionedAgents("@Lead then @Menciones de bots and @Lead", AGENTS).map((a) => a.id)).toEqual(["b-1", "s-1"]);
  });
});

describe("linkMentions", () => {
  it("writes each named agent as a link to its id, and leaves the rest as typed", () => {
    expect(linkMentions("@Lead sigue con @Menciones de bots, o @nadie", AGENTS)).toBe(
      "[@Lead](crew:b-1) sigue con [@Menciones de bots](crew:s-1), o @nadie",
    );
  });

  it("names a worktree by its path, in angle brackets when the path needs them", () => {
    const trees = [{ name: "feat/x", path: "/repo/.worktrees/x" }, { name: "my tree", path: "/my repo/t" }];
    expect(linkMentions("mira @feat/x y @my tree y @Lead", AGENTS.slice(2), trees)).toBe(
      "mira [@feat/x](crew:/repo/.worktrees/x) y [@my tree](<crew:/my repo/t>) y [@Lead](crew:b-1)",
    );
  });

  it("escapes the brackets of a name", () => {
    expect(linkMentions("@a [b]", [session("s-9", "a [b]", "terminal", 1)])).toBe("[@a \\[b\\]](crew:s-9)");
  });

  it("leaves a message that names nobody as it is", () => {
    expect(linkMentions("hola @", AGENTS)).toBe("hola @");
  });
});

describe("a note from before the links", () => {
  const head = "[Crew mentions: what the names above stand for: a bot's or session's id, for read_session, send_message and delegate; a worktree's path, for delegate's or start_session's worktree]";

  it("still comes off the text and brings its agents and worktrees back as refs", () => {
    const text = `@Lead mira @feat/x\n\n${head}\n- @Lead: bot b-1 (claude, idle)\n- @feat/x: worktree /repo/.worktrees/x`;
    expect(splitAgentNote(text)).toEqual({
      body: "@Lead mira @feat/x",
      agents: [
        { name: "Lead", kind: "bot", id: "b-1", provider: "claude" },
        { name: "feat/x", kind: "worktree", id: "/repo/.worktrees/x", provider: "" },
      ],
    });
  });

  it("still splits a note written before worktrees could be named", () => {
    const text = "#Lead hola\n\n[Crew mentions: the ids of the bots and sessions named above, for read_session, send_message and delegate]\n- #Lead: bot b-1 (claude, idle)";
    expect(splitAgentNote(text)).toEqual({ body: "#Lead hola", agents: [{ name: "Lead", kind: "bot", id: "b-1", provider: "claude" }] });
  });

  it("leaves a message with no note as it is", () => {
    expect(splitAgentNote("hola")).toEqual({ body: "hola", agents: [] });
  });
});
