import { describe, expect, it } from "vitest";
import type { Block, ToolDetail, ToolStatus } from "./protocol";
import { callTitle, happened, howLong, howShort, printed, stepFailed, stepOpens, stepText, workText } from "./steps";

const call = (detail?: ToolDetail, name = "Tool", status: ToolStatus = "completed", title = name): Block => ({
  id: "1",
  role: "tool",
  text: title,
  tool: { callId: "1", name, title, status, ...(detail && { detail }) },
});

describe("a step's line", () => {
  it.each<[ToolDetail, string, string]>([
    [{ kind: "command", command: "\nnpm test\nnpm run lint" }, "Ran npm test", "Running npm test"],
    [{ kind: "file", path: "/home/me/src/App.tsx" }, "Read App.tsx", "Reading App.tsx"],
    [{ kind: "search", query: "useMemo" }, "Searched for useMemo", "Searching for useMemo"],
    [{ kind: "fetch", url: "https://example.com/a" }, "Opened example.com", "Opening example.com"],
    [{ kind: "mcp", server: "claude_ai_Gmail", tool: "search_threads" }, "Gmail: search threads", "Gmail: search threads"],
  ])("%j", (detail, did, doing) => {
    expect(stepText(call(detail))).toBe(did);
    expect(stepText(call(detail), true)).toBe(doing);
  });

  it("tells a file that was written from one that was changed", () => {
    expect(stepText(call({ kind: "edit", path: "/a/b.md" }, "Write"))).toBe("Wrote b.md");
    expect(stepText(call({ kind: "edit", path: "/a/b.md" }, "Edit"))).toBe("Edited b.md");
  });

  it("says what a call is while it is still being written, unless its title already does", () => {
    expect(stepText(call(undefined, "Bash", "pending"), true)).toBe("Running a command");
    expect(stepText(call(undefined, "AskUserQuestion", "pending"), true)).toBe("Writing a question");
    expect(stepText(call(undefined, "mcp__crew__send_message", "pending", "Message"), true)).toBe("Writing a message");
    expect(stepText(call(undefined, "bash", "pending", "npm test"), true)).toBe("npm test");
    expect(stepText(call(undefined, "Bash"))).toBe("Bash");
  });

  it("cleans the names that only a CLI uses", () => {
    expect(callTitle("mcp__chrome-devtools__take_snapshot")).toBe("Chrome devtools: take snapshot");
    expect(callTitle("mcp__crew__list_peers")).toBe("List peers");
    expect(callTitle("Crew start process web", "mcp__crew__start_process")).toBe("Start process web");
    expect(callTitle("Read the docs")).toBe("Read the docs");
  });
});

describe("the line of several steps", () => {
  const ran = (command: string, status: ToolStatus = "completed") => call({ kind: "command", command }, "Bash", status);

  it("says the call that runs, not one written after it that waits", () => {
    expect(workText([ran("sleep 6", "pending"), ran("touch b", "pending")], true, null)).toBe("Running sleep 6");
    expect(workText([ran("a"), ran("b", "pending"), ran("c", "pending")], true, null)).toBe("Running b");
    expect(workText([ran("a"), ran("b")], true, null)).toBe("Running b");
  });

  it("does not count as run what has not ended", () => {
    expect(workText([ran("a"), ran("b", "pending")], false, null)).toBe("Ran a");
    expect(workText([ran("a"), ran("b"), ran("c", "pending")], false, 2_000)).toBe("Ran 2 tools");
    expect(workText([ran("b", "pending")], false, null)).toBe("Running b");
    expect(workText([ran("a"), ran("b")], false, 61_000)).toBe("Worked for 1 minute");
  });
});

it("failed when its command did, whatever its status", () => {
  expect(stepFailed(call({ kind: "command", command: "x", exitCode: 1 }))).toBe(true);
  expect(stepFailed(call({ kind: "command", command: "x", exitCode: 0 }))).toBe(false);
  expect(stepFailed(call(undefined, "Tool", "failed"))).toBe(true);
});

it("does not show as printed what Claude is told when nothing was", () => {
  expect(printed("(Bash completed with no output)")).toBe("");
  expect(printed("(Bash completed with no output)\nmore")).toBe("(Bash completed with no output)\nmore");
  expect(printed()).toBe("");
});

it("opens only onto something", () => {
  expect(stepOpens(call())).toBe(false);
  expect(stepOpens(call({ kind: "search", query: "a", output: " " }))).toBe(false);
  expect(stepOpens(call({ kind: "output", text: "42" }))).toBe(true);
});

describe("what happened, in a line", () => {
  it("says who wrote, and keeps the whole letter", () => {
    const letter: Block = { id: "1", role: "user", text: "It is done.\n\nThe tests pass.", fromBot: { id: "b", name: "Atlas" } };
    expect(happened(letter)).toMatchObject({ what: "Atlas wrote", text: "It is done.", whole: letter.text });
  });

  it("says a line of Markdown as its words", () => {
    const say = (text: string) => happened({ id: "1", role: "user", text, fromBot: { id: "b", name: "Atlas" } }).text;
    expect(say("## **Two** left in `a.ts`, see [the list](https://example.com)")).toBe("Two left in a.ts, see the list");
    expect(say("snake_case_name and 2 * 3")).toBe("snake_case_name and 2 * 3");
  });

  it("tells an agent at work in the background from one that reported", () => {
    const agent = { kind: "agent", description: "Map the parser", background: true } as const;
    expect(happened(call(agent)).state).toBe("running");
    expect(happened(call({ ...agent, output: "Mapped." }))).toMatchObject({ what: "Map the parser", state: "done", whole: "Mapped." });
  });

  it("says why a letter did not go", () => {
    expect(happened(call({ kind: "message", to: "Scout", text: "Hi", error: "It exited." }))).toMatchObject({ what: "Could not write to Scout", text: "It exited.", state: "failed" });
    expect(happened(call({ kind: "message", to: "user", text: "Hi", error: "It is too long." })).what).toBe("Could not write to you");
  });
});

it.each([[400, "1 second"], [8_200, "8 seconds"], [125_000, "2 minutes"], [3_840_000, "1 hour 4 minutes"], [7_200_000, "2 hours"]])("%i ms is %s", (ms, words) => expect(howLong(ms)).toBe(words));

it.each([[400, "0.4s"], [12_300, "12s"], [60_000, "1m"], [192_000, "3m 12s"]])("%i ms is %s, short", (ms, words) => expect(howShort(ms)).toBe(words));
