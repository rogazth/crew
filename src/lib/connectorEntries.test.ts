import { describe, expect, it } from "vitest";
import { addressIn, entriesOf, groupsOf, hasNoSignIn, nameOfAddress, nameOfServer, offeredAccounts, toolAbout, toolName, type Show } from "./connectorEntries";
import { plainAbout } from "./knownConnectors";
import type { AccountState, BuiltinConnector, Connector, ConnectorAccount, RegistryServer } from "./protocol";

const server = (name: string, title: string): RegistryServer => ({ name, title, description: `About ${title}`, publisher: "x.com", remoteUrl: "https://mcp.x.com/mcp", iconUrl: null, firstParty: true, updatedAt: "" });
const builtin = (id: string, name: string): BuiltinConnector => ({ id, name, description: "", server: "x.googleapis.com", iconUrl: null, family: "google", unavailable: null, tools: [] });
const account = (state: AccountState, identity: string | null = null, more: Partial<ConnectorAccount> = {}): ConnectorAccount => ({ id: `${state}${identity}`, connectorId: "c", label: "Account 1", identity, state, error: null, workspaces: null, tools: [], toolsOff: [], createdAt: 0, ...more });
const connector = (name: string, from: Partial<Connector>, ...accounts: ConnectorAccount[]): Connector => ({ id: name, name, registryName: null, url: `https://${name}.dev/mcp`, iconUrl: null, description: "", publisher: "", refused: null, builtin: null, accounts, createdAt: 0, ...from });

const lists = {
  connectors: [
    connector("Linear", { registryName: "app.linear/linear" }, account("connected", "ana@x.com")),
    connector("Wiki", {}, account("expired"), account("connected", "ana@x.com")),
    connector("Gmail", { builtin: "google.gmail" }, account("failed", "ana@x.com", { waitingOn: "studio" })),
    connector("Left", {}, account("pending")),
  ],
  builtins: [builtin("google.gmail", "Gmail"), builtin("google.drive", "Drive")],
  servers: [server("com.notion/mcp", "Notion MCP"), server("app.linear/linear", "Linear")],
};
const seen = (show: Show, query = "", held = {}) => groupsOf(lists, { show, query, found: query !== "", held }).map(({ name, entries }) => `${name}: ${entries.map((entry) => entry.name).join(", ")}`);

describe("the groups", () => {
  it("has what wants the person first, then what is connected, then what can be, each once", () => {
    expect(seen("all")).toEqual(["Needs you: Wiki", "Connected: Gmail, Linear", "Not connected: Left", "Google: Drive", "Popular: Notion"]);
    expect(seen("connected")).toEqual(["Needs you: Wiki", "Connected: Gmail, Linear"]);
    expect(seen("available")).toEqual(["Not connected: Left", "Google: Drive", "Popular: Notion"]);
  });

  it("finds by name, by who is signed in, and by family", () => {
    expect(seen("all", "ana@")).toEqual(["Needs you: Wiki", "Connected: Gmail, Linear", "Found: Notion"]);
    expect(seen("available", "google")).toEqual(["Google: Drive", "Found: Notion"]);
  });

  it("leaves a line where it was while something is done to it", () => {
    expect(seen("all", "", { "registry:app.linear/linear": "free", "address:https://Wiki.dev/mcp": "needs" })).toEqual(["Needs you: Wiki", "Connected: Gmail", "Not connected: Left", "Google: Drive", "Popular: Notion, Linear"]);
  });

  it("keeps one word for a connector before it is connected and after", () => {
    const linear = entriesOf(lists).get("registry:app.linear/linear");
    expect(linear).toMatchObject({ name: "Linear", about: "Find, make and update issues and projects", connector: { id: "Linear" } });
  });
});

it("says what a connector is for, and not what kind of thing it is", () => {
  expect(plainAbout("MCP server integrating with Stripe - tools for customers")).toBe("Stripe - tools for customers");
  expect(plainAbout("Official Neon MCP server for managing Neon projects")).toBe("Managing Neon projects");
  expect(plainAbout("Create, search, edit designs")).toBe("Create, search, edit designs");
});

it("names what has no good name", () => {
  expect(nameOfServer({ title: "Notion MCP Server", name: "com.notion/mcp" })).toBe("Notion");
  expect(nameOfServer({ title: null, name: "com.stripe/mcp" })).toBe("Stripe");
  expect(nameOfServer({ title: null, name: "io.github.getsentry/sentry-mcp" })).toBe("Sentry");
  expect(nameOfAddress("https://mcp.acme.com/mcp")).toBe("Acme");
  expect(toolName({ title: null, name: "create_page" })).toBe("Create page");
  expect(toolName({ title: null, name: "listIssues" })).toBe("List issues");
  expect(toolAbout({ description: "\nMakes a page. Takes markdown.\nMore" })).toBe("Makes a page");
});

it("takes an address with no https, and nothing that is not one", () => {
  expect(addressIn(" mcp.acme.com/mcp ")).toBe("https://mcp.acme.com/mcp");
  expect(addressIn("http://127.0.0.1:4000/mcp")).toBe("http://127.0.0.1:4000/mcp");
  for (const typed of ["", "acme", "http://acme.com", "javascript:alert(1)", "https://a b.com"]) expect(addressIn(typed)).toBeNull();
});

it("offers the accounts its family has and it does not", () => {
  const connectors = [connector("Gmail", { builtin: "google.gmail" }, account("connected", "Ana@x.com"), account("connected", "bo@x.com")), connector("Drive", { builtin: "google.drive" }, account("connected", "bo@x.com"))];
  expect(offeredAccounts(lists.builtins[1]!, lists.builtins, connectors)).toEqual(["Ana@x.com"]);
});

it("knows a server with no sign in from one that is down", () => {
  expect(hasNoSignIn("Couldn't start the sign-in to Acme: acme.dev publishes no sign-in metadata")).toBe(true);
  expect(hasNoSignIn("GitHub doesn't let Crew sign in: github.com does not let apps register themselves. Use it through a CLI's own sign-in.")).toBe(true);
  expect(hasNoSignIn("Couldn't start the sign-in to Acme: connection refused")).toBe(false);
});
