import { expect, it } from "vitest";
import type { ApprovalRemember, RememberRule } from "./protocol";
import { alwaysText } from "./remember";

const NOTHING = { body: [], facts: [] };
const says = (rules: (Partial<Omit<RememberRule, "covers">> & { covers: string })[], card: Parameters<typeof alwaysText>[1] = NOTHING, until: ApprovalRemember["until"] = "session") =>
  alwaysText({ until, rules: rules.map((rule) => ({ tool: "", rule: "the rule", ...rule }) as RememberRule) }, card);

it("says how much it would allow", () => {
  expect(says([{ tool: "Edit", covers: "folder", value: "/tmp/p" }])).toBe("Always allow edits in /tmp/p");
  expect(says([{ tool: "Bash", covers: "prefix", value: "git push" }])).toBe('Always allow commands that start with "git push"');
  expect(says([{ tool: "Bash", covers: "prefix", value: "npm" }, { tool: "Read", covers: "folder", value: "/etc" }])).toBe('Always allow commands that start with "npm" and reading in /etc');
  expect(says([{ tool: "Bash", covers: "prefix", value: "echo" }, { tool: "Bash", covers: "prefix", value: "rm" }])).toBe('Always allow commands that start with "echo" or "rm"');
  expect(says([{ tool: "WebFetch", covers: "domain", value: "a.dev" }])).toBe("Always allow pages of a.dev");
  expect(says([{ tool: "edit", covers: "all" }])).toBe("Always allow edits");
  expect(says([{ tool: "mcp__mail__send", covers: "all" }], NOTHING, "project")).toBe("Always allow every use of Mail: send in this project");
  expect(says([{ tool: "edit", covers: "all" }], NOTHING, "project")).toBe("Always allow edits in this project");
  expect(says([{ tool: "shell", covers: "prefix", value: "npm" }], NOTHING, "project")).toBe('Always allow commands that start with "npm", saved for this project');
});

it("says once what the card has", () => {
  const card = { body: [{ text: "npm publish" }], facts: [{ name: "Write in", value: "/a\n/b\n/c" }] };
  expect(says([{ tool: "bash", covers: "command", value: "npm publish", cwd: "/tmp" }], card)).toBe("Always allow this same command in /tmp");
  const folders = ["/a", "/b", "/c"].map((value) => ({ tool: "write", covers: "folder", value }));
  expect(says([...folders, { tool: "network", covers: "all" }], card)).toBe("Always allow edits in these 3 folders and the network");
  expect(says([...folders, { tool: "write", covers: "folder", value: "/d" }], card)).toBe("Always allow edits in /a, /b, /c and /d");
  expect(says([...folders, { tool: "write", covers: "folder", value: "/" }], card)).toBe("Always allow edits in / (the whole disk)");
});

it("gives the provider's own words for what it does not know, and shows what hides in them", () => {
  expect(says([{ tool: "Edit", covers: "pattern", value: "src/**", rule: "Edit(src/**)" }])).toBe('Always allow "Edit(src/**)"');
  expect(says([{ tool: "Bash", covers: "sometimes", value: "x", rule: "Bash(x)" }])).toBe('Always allow commands like "x"');
  expect(says([{ tool: "Bash", covers: "prefix", value: "rm\u202E" }])).toContain("[U+202E]");
});

it("does not say it is only this when nobody knows", () => {
  expect(alwaysText(undefined, NOTHING)).toBe("Always allow");
  expect(says([])).toBe("Always allow");
});
