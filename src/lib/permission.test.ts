import { describe, expect, it } from "vitest";
import { permissionView } from "./permission";

const asked = (name: string, input: Record<string, unknown>, text = "") => permissionView({ text, approval: { requestId: 1, name, input } });

describe("what an agent asks leave for", () => {
  it("is a command, with what it is for", () => {
    expect(asked("Bash", { command: "npm i\nnpm test", description: "Install and test" })).toMatchObject({ kind: "command", title: "Run a command", line: "Install and test", body: [{ text: "npm i\nnpm test" }], facts: [], was: "Run npm i and 1 more line" });
    expect(asked("shell", {}, "touch asked").body).toEqual([{ text: "touch asked" }]);
    expect(asked("shell", { command: ["git", "commit", "-m", "it's me"], cwd: "/repo" })).toMatchObject({ body: [{ text: String.raw`git commit -m 'it'\''s me'` }], facts: [{ name: "Folder", value: "/repo" }] });
  });

  it("is a change to a file, before and after", () => {
    expect(asked("Edit", { file_path: "/r/src/App.tsx", old_string: "a", new_string: "b", replace_all: false })).toMatchObject({ title: "Edit App.tsx", line: "/r/src", body: [{ text: "a", old: true }, { text: "b" }], facts: [] });
    expect(asked("Write", { file_path: "/r/a.md", content: "x" })).toMatchObject({ title: "Write a.md", body: [{ text: "x" }], facts: [] });
    expect(asked("edit", { paths: ["/r/a.md", "/r/b.md"] })).toMatchObject({ title: "Edit 2 files", body: [{ text: "/r/a.md\n/r/b.md" }], facts: [] });
    expect(asked("edit", { path: "/r/a.md" }, "Delete a.md").title).toBe("Delete a.md");
    expect(asked("Edit", { file_path: "/r/a.md", old_string: "a", new_string: "" })).toMatchObject({ body: [{ text: "a", old: true }], facts: [] });
  });

  it("is a connector's tool, with what it is given", () => {
    expect(asked("mcp__claude_ai_Gmail__send_email", { to: "a@b.c", replyAll: true, cc: [] })).toMatchObject({
      kind: "connector",
      title: "Gmail: send email",
      facts: [{ name: "To", value: "a@b.c" }, { name: "Reply all", value: "Yes" }, { name: "Left empty", value: "Cc" }],
    }); // prettier-ignore
  });

  it("is said by its title when the tool is not known", () => {
    expect(asked("tool", {}, "web_fetch: https://a.dev/x").title).toBe("Open a.dev");
    expect(asked("", {}, "do a thing").title).toBe("Do a thing");
    expect(asked("send_fax", { to: "1" })).toMatchObject({ title: "Use send fax", facts: [{ name: "To", value: "1" }] });
  });
});

/** Everything a card says, in one string. */
const all = (view: ReturnType<typeof permissionView>) => JSON.stringify(view);

describe("nothing asked for is left out", () => {
  it("of what a tool is given, however much it is", () => {
    const input = Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`key_${at}`, `value ${at}`]));
    expect(asked("mcp__mail__send", input).facts).toHaveLength(30);
    const { facts } = asked("mcp__mail__send", { body: "x\n".repeat(500), to: "a@b.c", who: { ids: [1, 2] } });
    expect(facts.map(({ name }) => name)).toEqual(["To", "Body", "Who"]);
    expect(facts[1]!.value).toHaveLength(1000);
  });

  it("whatever the tool: a key nobody reads is a fact", () => {
    for (const name of ["Bash", "shell", "Edit", "Write", "MultiEdit", "NotebookEdit", "delete", "Read", "Grep", "WebFetch", "WebSearch", "permissions", "external_directory", "ExitPlanMode", "Task", "KillShell", "tool", "mcp__a__b"])
      expect(asked(name, { command: "c", file_path: "/a/b", surprise: "boo", nested: { deep: ["boo2"] } }).facts.map(({ name }) => name), name).toEqual(expect.arrayContaining(["Surprise", "Nested"]));
  });

  it("of what makes a command more than it reads", () => {
    expect(asked("Bash", { command: "npm test", dangerouslyDisableSandbox: true, run_in_background: true, timeout: 600000 }).facts).toEqual([
      { name: "Outside the sandbox", value: "Yes" },
      { name: "In the background", value: "Yes" },
      { name: "Timeout", value: "10 minutes" },
    ]);
    // Grok's is in a unit nobody here knows.
    expect(asked("Bash", { variant: "Bash", command: "ls", timeout: 90 }).facts).toEqual([{ name: "Timeout", value: "90" }]);
    expect(asked("bash", { command: "npm publish", cwd: "/tmp", reason: "needs the network" })).toMatchObject({ line: "needs the network", facts: [{ name: "Folder", value: "/tmp" }] });
    expect(asked("Bash", { variant: "Bash", command: "ls", is_background: false }).facts).toEqual([]);
  });

  it("of an edit: every match, each of several changes, a cell that goes", () => {
    expect(asked("Edit", { file_path: "/a/b.ts", old_string: "x", new_string: "y", replace_all: true }).facts).toEqual([{ name: "Everywhere in the file", value: "Yes" }]);
    const edits = [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d", replace_all: true }];
    expect(asked("MultiEdit", { file_path: "/a/b.ts", edits })).toMatchObject({ body: [{ text: "a", old: true }, { text: "b" }, { text: "c", old: true }, { text: "d" }], facts: [{ name: "Change 2, everywhere in the file", value: "Yes" }] });
    expect(asked("NotebookEdit", { notebook_path: "/a/b.ipynb", cell_id: "c1", edit_mode: "delete", new_source: "" })).toMatchObject({ title: "Delete a cell of b.ipynb", facts: [{ name: "Cell id", value: "c1" }] });
    expect(asked("Write", { file_path: "/a/b.ts", content: "" }).facts).toEqual([{ name: "Left empty", value: "Content" }]);
  });

  it("of what Codex wants to write in and why", () => {
    expect(asked("edit", { paths: ["/home/me/notes.md"], grant_root: "/", reason: "outside" }, "Edit notes.md").facts).toEqual([
      { name: "Write in", value: "/ (the whole disk)" },
      { name: "Reason", value: "outside" },
    ]);
    const permissions = { network: { enabled: true }, fileSystem: { read: ["/etc"], write: ["/srv/a", "/"], entries: [{ path: "/x" }] }, more: { of: "it" } };
    const view = asked("permissions", { permissions, reason: "to install" });
    expect(view).toMatchObject({ line: "to install" });
    expect(view.facts).toMatchObject([{ name: "Write in", value: "/ (the whole disk)\n/srv/a" }, { name: "Read", value: "/etc" }, { name: "Files, entries" }, { name: "Use", value: "The network" }, { name: "More" }]);
  });

  it("but what the CLI only says again", () => {
    expect(asked("shell", { command: "npm test", metadata: { command: "npm test" } }).facts).toEqual([]);
    expect(asked("shell", { command: "cat x", metadata: { command: "cat x", root: "/etc" } }).facts.map(({ name }) => name)).toEqual(["Metadata"]);
  });

  it("of what opencode asks for besides the call", () => {
    expect(asked("shell", { command: "cat /etc/hosts", asks: { action: "external_directory", resources: ["/etc/*"] } }).facts).toEqual([{ name: "Outside its folder", value: "/etc/*" }]);
    expect(asked("shell", { command: "ls", asks: { action: "web_fetch", resources: [], why: "x" } }).facts).toEqual([{ name: "Also asks to web fetch", value: "Yes" }, { name: "Why", value: "x" }]); // prettier-ignore
    expect(asked("edit", { path: "/a/b", asks: "boo" }).facts).toEqual([{ name: "Asks", value: "boo" }]);
  });

  it("of files Codex deletes, moves or makes", () => {
    const change = (kind: string, path: string, movePath?: string) => ({ kind, path, movePath: movePath ?? null });
    expect(asked("edit", { paths: ["/a/b.md"], changes: [change("delete", "/a/b.md")] }, "Edit b.md")).toMatchObject({ title: "Delete b.md", facts: [] });
    expect(asked("edit", { paths: ["/a/b.md"], changes: [change("update", "/a/b.md", "/etc/b.md")] })).toMatchObject({ title: "Move b.md", facts: [{ name: "To", value: "/etc/b.md" }] });
    expect(asked("edit", { paths: ["/a", "/b", "/c"], changes: [change("delete", "/a"), change("update", "/b", "/d")] })).toMatchObject({ title: "Edit 3 files", facts: [{ name: "Deletes", value: "/a" }, { name: "Moves", value: "/b to /d" }] });
    expect(asked("edit", { paths: ["/a"], changes: [change("melt", "/a")] }).facts.map(({ name }) => name)).toEqual(["Changes"]);
  });
});

describe("a title and its line", () => {
  it("show what hides in them", () => {
    expect(asked("Write", { file_path: "/home/me/\u202Egnp.sh.exe", content: "x" }).title).toBe("Write [U+202E]gnp.sh.exe");
    expect(asked("Bash", { command: "ls\u200B -la\u202E" }).was).toBe("Run ls[U+200B] -la[U+202E]");
    expect(all(asked("Bash", { command: "ls", description: "Safe\u2028Allowed" }))).toContain("Safe[U+2028]Allowed");
  });

  it("are never so long that the rest is out of sight", () => {
    const long = "word ".repeat(200);
    for (const [name, input] of [["Bash", { command: "ls", description: long }], ["WebSearch", { query: long }], ["Grep", { pattern: long, path: long }], ["Read", { file_path: `/${"a/".repeat(500)}b` }], ["tool", {}]] as const) {
      const view = asked(name, input, long);
      expect(view.title.length + (view.line?.length ?? 0), name).toBeLessThan(300);
      expect(all(view).length, name).toBeGreaterThan(900);
    }
  });
});
