import { describe, expect, it } from "vitest";
import type { Block, ToolDetail, ToolStatus } from "./protocol";
import { callTitle, happened, printed, stepDetail, stepFailed, stepOpens, stepText } from "./steps";

const call = (detail?: ToolDetail, name = "Tool", status: ToolStatus = "completed", title = name): Block => ({
  id: "1",
  role: "tool",
  text: title,
  tool: { callId: "1", name, title, status, ...(detail && { detail }) },
});

describe("a step's line", () => {
  it.each<[ToolDetail, string, string]>([
    [{ kind: "command", command: "\nls src\nwc -l a" }, "Ran a command", "Running a command"],
    [{ kind: "command", command: "cd app && npm test" }, "Ran the tests", "Running the tests"],
    [{ kind: "file", path: "/home/me/src/App.tsx" }, "Read App.tsx", "Reading App.tsx"],
    [{ kind: "search", query: "useMemo" }, "Searched the project", "Searching the project"],
    [{ kind: "fetch", url: "https://example.com/a" }, "Looked at example.com", "Looking at example.com"],
    [{ kind: "mcp", server: "claude_ai_Gmail", tool: "search_threads" }, "Used Gmail", "Using Gmail"],
    [{ kind: "mcp", server: "claude_ai_Atlassian_MCP", tool: "getJiraIssue" }, "Used Atlassian", "Using Atlassian"],
  ])("%j", (detail, did, doing) => {
    expect(stepText(call(detail))).toBe(did);
    expect(stepText(call(detail), true)).toBe(doing);
  });

  it("uses what its author says a command is for, when they do", () => {
    const told = { kind: "command", command: "wc -l a", description: "Count the lines" } as ToolDetail;
    expect(stepText(call(told))).toBe("Count the lines");
    expect(stepDetail(call(told))).toBe("wc -l a");
  });

  it.each<[ToolDetail, string]>([
    [{ kind: "command", command: "cd /home/me/app && ls src\nwc" }, "ls src"],
    [{ kind: "command", command: "cd app" }, "cd app"],
    [{ kind: "file", path: "/home/me/app/src/App.tsx" }, "src"],
    [{ kind: "file", path: "/home/me/other/App.tsx" }, "~/other"],
    [{ kind: "edit", path: "/home/me/app/src/App.tsx", added: 3, removed: 1 }, "+3 −1 · src"],
    [{ kind: "edit", path: "/home/me/app/App.tsx" }, ""],
    [{ kind: "mcp", server: "claude_ai_Atlassian_MCP", tool: "getJiraIssue" }, "Get jira issue"],
    [{ kind: "search", query: "useMemo" }, "useMemo"],
    [{ kind: "fetch", url: "https://example.com/a/" }, "example.com/a"],
  ])("goes with what there was to it: %j", (detail, says) => expect(stepDetail(call(detail), "/home/me/app")).toBe(says));

  it("tells a file that was written from one that was changed", () => {
    expect(stepText(call({ kind: "edit", path: "/a/b.md" }, "Write"))).toBe("Wrote b.md");
    expect(stepText(call({ kind: "edit", path: "/a/b.md" }, "Edit"))).toBe("Edited b.md");
  });

  it("says what a call is while it is still being written, unless its title already does", () => {
    expect(stepText(call(undefined, "Bash", "pending"), true)).toBe("Running a command");
    expect(stepText(call(undefined, "AskUserQuestion", "pending"), true)).toBe("Writing a question");
    expect(stepText(call(undefined, "mcp__crew__send_message", "pending", "Message"), true)).toBe("Writing a message");
    expect(stepText(call(undefined, "bash", "pending", "npm test"), true)).toBe("Running a command");
  });

  it("tells the calls of Crew by the one they were for, in the past, and never by an id", () => {
    const id = "56a71090-2681-4f0a-9d3e-1b2c3d4e5f60";
    const names = (known: string) => (known.startsWith("56a71090") ? "Tab nuevo en el celular" : undefined);
    expect(stepText(call(undefined, "mcp__crew__read_session", "completed", `Read ${id}`), false, names)).toBe("Read Tab nuevo en el celular");
    expect(stepText(call(undefined, "mcp__crew__read_session", "completed", "Read 56a71090"), false, names)).toBe("Read Tab nuevo en el celular");
    expect(stepText(call(undefined, "mcp__crew__read_session", "completed", "Read 3de6f9ef"), false, names)).toBe("Read a conversation");
    expect(stepText(call(undefined, "mcp__crew__read_session", "completed", "Read"))).toBe("Read a conversation");
    expect(stepText(call(undefined, "mcp__crew__stop_session", "completed", `Stop ${id}`))).toBe("Stopped a conversation");
    expect(stepText(call(undefined, "mcp__crew__list_peers", "completed", "See who is in the workspace"))).toBe("Checked who is in the workspace");
    expect(stepText(call(undefined, "mcp__crew__list_models", "completed", "List models"))).toBe("Listed the models");
    expect(stepText(call(undefined, "mcp__crew__control_process", "completed", "Start process app-host"))).toBe("Started process app-host");
    expect(stepText(call(undefined, "mcp__crew__delete_process", "completed", `Delete process ${id}`))).toBe("Deleted a process");
    expect(stepText(call({ kind: "message", to: "user", text: "Done" } as ToolDetail, "mcp__crew__send_message", "completed", "Message user"))).toBe("Wrote to you");
  });

  it("tells the browser by what it did, and keeps the script of one that ran one for after", () => {
    expect(stepText(call(undefined, "mcp__crew__browser_snapshot", "completed", "Read the page"))).toBe("Read the page");
    expect(stepText(call(undefined, "mcp__crew__browser_screenshot", "completed", "Screenshot the page"))).toBe("Took a screenshot of the page");
    expect(stepText(call(undefined, "mcp__crew__browser_navigate", "completed", "Go to localhost:1421"))).toBe("Went to localhost:1421");
    expect(stepText(call(undefined, "mcp__crew__browser_act", "completed", "Click"), true)).toBe("Using the browser");
    const script = call(undefined, "mcp__crew__browser_evaluate", "completed", "Run document.title on the page");
    expect(stepText(script)).toBe("Ran a script on the page");
    expect(stepDetail(script)).toBe("document.title");
  });

  it("lists a folder without telling its path, and a picture by what it is", () => {
    const folder = call(undefined, "list_dir", "completed", "List /home/me/crew/src");
    expect(stepText(folder)).toBe("Listed a folder");
    expect(stepDetail(folder, "/home/me/crew")).toBe("src");
    expect(stepText(call({ kind: "file", path: "/home/me/.crew/screens/c0691c3d-1cf3-4784-8658-011a13f0e0fc.png" }))).toBe("Read a screenshot");
  });

  it("goes by the title of a call that comes with nothing else", () => {
    expect(stepText(call(undefined, "search", "completed", "X search: crew"))).toBe("Searched the web");
    expect(stepText(call(undefined, "web_fetch", "completed", "Fetch: https://example.com/a"))).toBe("Looked at example.com");
    expect(stepText(call(undefined, "ToolSearch", "completed", "Load mcp__a__b"))).toBe("Got its tools ready");
    // Grok sends the pattern it looked for as the title: the line says what it did, and the pattern goes after.
    const pattern = call(undefined, "search", "completed", "popover|drawer");
    expect(stepText(pattern)).toBe("Searched the project");
    expect(stepDetail(pattern)).toBe("popover|drawer");
    expect(stepText(call(undefined, "search", "completed", 'Search tools: "crew send_message"'))).toBe("Got its tools ready");
  });

  it("cleans the names that only a CLI uses", () => {
    expect(callTitle("mcp__chrome-devtools__take_snapshot")).toBe("Chrome devtools: take snapshot");
    expect(callTitle("mcp__crew__list_peers")).toBe("List peers");
    expect(callTitle("Crew start process web", "mcp__crew__start_process")).toBe("Start process web");
    expect(callTitle("Read the docs")).toBe("Read the docs");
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
    expect(happened(letter)).toMatchObject({ what: "Got a message", who: ["Atlas"], text: "It is done.", whole: letter.text });
  });

  it("says a line of Markdown as its words", () => {
    const say = (text: string) => happened({ id: "1", role: "user", text, fromBot: { id: "b", name: "Atlas" } }).text;
    expect(say("## **Two** left in `a.ts`, see [the list](https://example.com)")).toBe("Two left in a.ts, see the list");
    expect(say("snake_case_name and 2 * 3")).toBe("snake_case_name and 2 * 3");
  });

  it("tells an agent at work in the background from one that reported", () => {
    const agent = { kind: "agent", description: "Map the parser", background: true } as const;
    expect(happened(call(agent)).state).toBe("running");
    expect(happened(call({ ...agent, output: "Mapped." }))).toMatchObject({ what: "Started 1 agent", who: ["Map the parser"], state: "done", whole: "Mapped." });
  });

  it("says why a letter did not go", () => {
    expect(happened(call({ kind: "message", to: "Scout", text: "Hi", error: "It exited." }))).toMatchObject({ what: "Could not send a message", who: ["Scout"], text: "It exited.", state: "failed" });
    expect(happened(call({ kind: "message", to: "user", text: "Hi", error: "It is too long." })).what).toBe("Could not write to you");
  });

  it("keeps names out of the line", () => {
    const targets = ["billing-ui", "refunds-api"].map((name) => ({ name }));
    expect(happened(call({ kind: "message", to: "reviewer", text: "Review it", what: "start" }))).toMatchObject({ what: "Started 1 agent", who: ["reviewer"] });
    expect(happened(call({ kind: "message", to: "s1", toName: "Scout", text: "Hi" }))).toMatchObject({ what: "Sent a message", who: ["Scout"] });
    expect(happened(call({ kind: "crew", verb: "start_sessions", targets }))).toMatchObject({ what: "Started 2 agents", who: ["billing-ui", "refunds-api"] });
    expect(happened(call({ kind: "crew", verb: "stop_session", targets: targets.slice(1) }))).toMatchObject({ what: "Stopped 1 agent", who: ["refunds-api"] });
    expect(happened(call({ kind: "crew", verb: "update_session", targets: targets.slice(1), note: "rename", text: "refunds" }))).toMatchObject({ what: "Renamed 1 session", text: "", whole: "refunds" });
  });
});
