import { describe, expect, it } from "vitest";
import { accountsOf, workspacesWith } from "./connectors";
import type { Connector, ConnectorAccount } from "./protocol";

const account = (id: string, state: ConnectorAccount["state"], identity: string | null = null): ConnectorAccount => ({
  id,
  connectorId: "c",
  label: "Account 1",
  identity,
  state,
  error: null,
  workspaces: null,
  tools: [],
  toolsOff: [],
  createdAt: 0,
});
const connector = (name: string, ...accounts: ConnectorAccount[]) => ({ id: name, name, iconUrl: null, accounts }) as unknown as Connector;

it("lists the accounts that are signed in, by connector", () => {
  const list = accountsOf([connector("Linear", account("l", "connected", "ana@acme.dev")), connector("GitHub", account("g", "connected"), account("x", "expired"))]);
  expect(list.map((one) => [one.id, one.connector, one.who])).toEqual([
    ["g", "GitHub", "Account 1"],
    ["l", "Linear", "ana@acme.dev"],
  ]);
});

describe("an account in a new workspace", () => {
  const all = ["home", "shop", "new"];
  it("stays for every workspace, or adds it to the ones it names", () => {
    expect(workspacesWith(null, "new", true, all)).toBeNull();
    expect(workspacesWith(["shop"], "new", true, all)).toEqual(["shop", "new"]);
    // Naming all there are is not being for those to come.
    expect(workspacesWith(["home", "shop"], "new", true, all)).toEqual(all);
  });
  it("is taken out of it alone", () => {
    expect(workspacesWith(null, "new", false, all)).toEqual(["home", "shop"]);
    expect(workspacesWith(["shop"], "new", false, all)).toEqual(["shop"]);
  });
});
