import { describe, expect, it } from "vitest";
import type { Block, ToolDetail, ToolStatus } from "./protocol";
import { chaptersOf, madeOf, nowDoing, summedUp } from "./work";

let count = 0;
const call = (detail?: ToolDetail, status: ToolStatus = "completed", name = "Tool"): Block => {
  const id = String((count += 1));
  return { id, role: "tool", text: name, tool: { callId: id, name, title: name, status, ...(detail && { detail }) } };
};
const ran = (command: string, status?: ToolStatus) => call({ kind: "command", command }, status, "Bash");
const edit = (path: string, status?: ToolStatus, lines = {}) => call({ kind: "edit", path, ...lines }, status, "Edit");
const read = (path: string, status?: ToolStatus) => call({ kind: "file", path }, status, "Read");
const app = (server: string, status?: ToolStatus) => call({ kind: "mcp", server, tool: "get_issue" }, status);
const thought = (text: string): Block => ({ id: String((count += 1)), role: "reasoning", text });
const says = (steps: Block[], ended = true) => {
  const { text, bad } = summedUp(steps, null, ended);
  return [text, bad].filter(Boolean).join(". ");
};

describe("what it is on", () => {
  it("is the call that runs, not one written after it that waits", () => {
    expect(nowDoing([ran("a"), ran("npm test", "pending"), read("/b.ts", "pending")]).text).toBe("Running the tests");
    expect(nowDoing([ran("a"), read("/b.ts")]).text).toBe("Reading b.ts");
  });
});

describe("what it was", () => {
  it("tells first what changed something, and what it only read when there was nothing else", () => {
    const looked = [read("/a.ts"), read("/b.ts"), call({ kind: "search", query: "x" })];
    expect(says(looked)).toBe("Read 2 files and searched the project");
    expect(says([...looked, edit("/a.ts"), edit("/a.ts"), edit("/b.ts"), ran("npm test"), app("claude_ai_Linear")])).toBe("Edited 2 files, ran the tests and used Linear");
  });

  it("is as short with sixty steps", () => {
    const many = Array.from({ length: 60 }, (_, at) => [ran(`ls ${at}`), edit(`/${at}.ts`), read(`/${at}.md`), ran("npm test"), ran("git commit -m x"), app("Linear")][at % 6]!);
    expect(says(many)).toBe("Edited 10 files, ran the tests and committed the changes");
    expect(summedUp(many, null, true).marks.length).toBeLessThanOrEqual(4);
  });

  it("invents nothing of commands it does not know", () => {
    expect(says([ran("ls"), ran("wc a"), ran("date"), ran("id"), ran("env")])).toBe("Ran 5 commands");
    expect(says([ran("ls")])).toBe("Ran a command");
  });

  it("tells a lone command in the agent's own words when they are short", () => {
    const described = (description: string, status?: ToolStatus) => call({ kind: "command", command: "wc -l a", description }, status, "Bash");
    const long = "Count the lines of every file that the ledger worker writes";
    expect(nowDoing([described(long, "pending")]).text).toBe(long);
    expect(says([described("Count the lines")])).toBe("Count the lines");
    expect(says([described(long)])).toBe("Ran a command");
    expect(says([described(long, "failed")])).toBe("The command failed");
    expect(says([described("Count the lines"), edit("/a.ts")])).toBe("Edited a.ts and ran a command");
    expect(chaptersOf([described(long)])[0]!.text).toBe(long);
  });

  it("is bad only when it ended so", () => {
    expect(says([ran("npm test", "failed"), edit("/a.ts"), ran("npm test")])).toBe("Edited a.ts and ran the tests");
    expect(says([edit("/a.ts"), edit("/b.ts"), ran("npm test", "failed")])).toBe("Edited 2 files. The tests failed");
    expect(says([edit("/a.ts"), ran("npm test", "failed"), read("/a.ts")])).toBe("Edited a.ts. The tests failed");
    expect(says([ran("ls"), ran("wc", "failed")])).toBe("Ran 2 commands. The last one failed");
    expect(says([edit("/a.ts"), read("/b.ts", "failed")])).toBe("Edited a.ts");
    expect(says([edit("/a.ts", "failed")])).toBe("Could not edit a.ts");
  });

  it("is not bad while the turn goes on", () => {
    expect(summedUp([edit("/a.ts"), ran("npm test", "failed")], null, false)).toMatchObject({ text: "Edited a.ts and ran the tests", bad: "" });
  });

  it("says where it was stopped", () => {
    expect(says([edit("/a.ts"), ran("npm test", "interrupted")])).toBe("Edited a.ts. Stopped while running the tests");
    expect(says([ran("npm test", "interrupted")])).toBe("Stopped while running the tests");
  });

  it("tells of thoughts and words when there was nothing more", () => {
    expect(summedUp([thought("Well"), thought("So")], 61_000, true).text).toBe("Thought for 1 minute");
    expect(says([thought(" "), ran("npm ci")])).toBe("Installed packages");
  });
});

describe("what it holds", () => {
  it("is by kinds, with a file once and each app on its own", () => {
    const chapters = chaptersOf([edit("/a.ts", "completed", { added: 3, removed: 1 }), ran("ls"), edit("/a.ts", "completed", { added: 2, removed: 0 }), edit("/b.ts"), app("Linear"), app("Sentry"), app("Linear")]);
    expect(chapters.map(({ text }) => text)).toEqual(["Edited 2 files", "Ran a command", "Used Linear 2 times", "Used Sentry"]);
    expect(chapters[0]!.items.map(({ text, lines }) => [text, lines])).toEqual([["a.ts", { added: 5, removed: 1 }], ["b.ts", null]]);
    expect(chapters[0]!.items[0]!.steps).toHaveLength(2);
  });

  it("says what was written on the way, when it was one thing", () => {
    expect(chaptersOf([ran("ls"), { id: "said", role: "assistant", text: "The heron waits" }, ran("ls")]).map(({ text }) => text)).toEqual(["Ran 2 commands", "The heron waits"]);
  });
});

it("is made again only when a block is another, and is the same while it says the same", () => {
  let made = 0;
  const [a, b] = [ran("a"), ran("b")];
  const pick = madeOf([a.id, b.id], (blocks) => ((made += 1), { count: blocks.length }));
  const first = pick({ blocks: new Map([[a.id, a], [b.id, b]]) });
  expect(pick({ blocks: new Map([[a.id, a], [b.id, b], ["z", a]]) })).toBe(first);
  expect(made).toBe(1);
  expect(pick({ blocks: new Map([[a.id, { ...a }], [b.id, b]]) })).toBe(first);
  expect(made).toBe(2);
});
