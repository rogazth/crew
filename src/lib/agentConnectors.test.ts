import { describe, expect, it } from "vitest";
import { astray, connectorsIn, copiesOf, isOnInCrew, parseChoices, type Copy } from "./agentConnectors";
import type { McpState, ProviderInventory, ProviderServer, RegistryServer } from "./protocol";

const server = (provider: string, name: string, state: McpState, more: Partial<ProviderServer> = {}): ProviderServer => ({
  provider,
  name,
  transport: "http",
  target: "https://mcp.context7.com/mcp",
  scope: "user",
  state,
  error: null,
  tools: null,
  offInCrew: false,
  canSignIn: true,
  canRemove: true,
  ...more,
});
const inventory = (...servers: ProviderServer[]): ProviderInventory[] => [{ provider: "x", installed: true, servers, error: null, checkedAt: 1, checking: false }];
const on = (envId: string, ...servers: ProviderServer[]) => copiesOf(envId, inventory(...servers));
const listed = (copies: Copy[], known = {}) => connectorsIn(copies, known).map(({ name, copies: held }) => `${name} ${held.map(({ envId, provider }) => `${envId}/${provider}`).join(" ")}`);
const registry = (name: string, title: string): RegistryServer => ({ name, title, description: "", publisher: "", remoteUrl: "", iconUrl: null, firstParty: true, updatedAt: "" });

describe("what the agents bring", () => {
  it("is one for each name, on whatever machine and in whatever CLI, what wants the person first", () => {
    const copies = [
      ...on("mac", server("grok", "context7", "connected"), server("claude", "plugin:figma:figma", "failed"), server("claude", "context7", "connected"), server("claude", "claude.ai Notion", "needs_auth")),
      ...on("studio", server("claude", "context7", "connected"), server("codex", "computer-use", "connected", { scope: "bundled" })),
    ];
    expect(listed(copies)).toEqual(["Notion mac/claude", "figma mac/claude", "context7 mac/claude studio/claude mac/grok"]);
  });

  it("is one when the registry knows two names as the same, but for two accounts in one CLI", () => {
    const known = { "https://n": registry("com.notion/mcp", "Notion MCP"), "https://f": registry("com.figma.mcp/mcp", "Figma") };
    const notion = on("mac", server("claude", "claude.ai Notion", "connected", { target: "https://n" }), server("codex", "notion-work", "connected", { target: "https://n" }));
    expect(listed(notion, known)).toEqual(["Notion mac/claude mac/codex"]);
    const figma = on("mac", server("codex", "figma-home", "connected", { target: "https://f" }), server("codex", "figma-work", "connected", { target: "https://f" }));
    expect(listed(figma, known)).toEqual(["figma-home mac/codex", "figma-work mac/codex"]);
  });

  it("does not ask for what is off", () => {
    const copies = on("mac", server("codex", "linear", "needs_auth", { offInCrew: true }), server("codex", "zed", "failed"));
    expect(listed(copies)).toEqual(["zed mac/codex", "linear mac/codex"]);
  });
});

it("is on while any copy is, until the person chooses, and finds the copies that do not follow", () => {
  const [one] = connectorsIn([...on("mac", server("claude", "a", "connected")), ...on("studio", server("claude", "a", "connected", { offInCrew: true }))], {});
  expect(isOnInCrew(one!, {})).toBe(true);
  expect(isOnInCrew(one!, { a: false })).toBe(false);
  expect(astray(one!, false).map(({ envId }) => envId)).toEqual(["mac"]);
  expect(astray(one!, true).map(({ envId }) => envId)).toEqual(["studio"]);
});

it("reads no choice from what is not one", () => {
  expect(parseChoices('{"a":false,"b":"no"}')).toEqual({ a: false });
  for (const raw of [null, "", "[]", "{"]) expect(parseChoices(raw)).toEqual({});
});
