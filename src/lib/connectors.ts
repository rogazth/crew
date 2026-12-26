import type { Connector, ConnectorAccount } from "./protocol";

/** An account that is signed in, and the connector it is of. */
export type Account = Pick<ConnectorAccount, "id" | "workspaces"> & { connector: string; who: string; logo: string | null };

/** Its name without what kind of thing it is, which some makers put after it. */
export const plainName = (name: string): string => name.replace(/\s+MCP(\s*Server)?$/i, "").trim() || name;

/** An older crewd leaves out what is null, and what it does not know. */
export const wholeConnector = (connector: Connector): Connector => ({
  ...connector,
  registryName: connector.registryName ?? null,
  iconUrl: connector.iconUrl ?? null,
  description: connector.description ?? "",
  publisher: connector.publisher ?? "",
  refused: connector.refused ?? null,
  builtin: connector.builtin ?? null,
  accounts: (connector.accounts ?? []).map(wholeAccount),
});

export const wholeAccount = (account: ConnectorAccount): ConnectorAccount => ({
  ...account,
  identity: account.identity ?? null,
  error: account.error ?? null,
  workspaces: account.workspaces ?? null,
  tools: account.tools ?? [],
  toolsOff: account.toolsOff ?? [],
});

/** The accounts signed in, by their connector's name. */
export function accountsOf(connectors: readonly Connector[]): Account[] {
  return connectors
    .map(wholeConnector)
    .flatMap(({ name, registryName, iconUrl, accounts }) =>
      accounts.filter((account) => account.state === "connected").map(({ id, workspaces, identity, label }) => ({ id, workspaces, connector: registryName ? plainName(name) : name, who: identity ?? label, logo: iconUrl })),
    )
    .sort((a, b) => a.connector.localeCompare(b.connector) || a.who.localeCompare(b.who));
}

/** What a workspace that is made now gets: an account is for every workspace, those to come too, or for the ones it names. */
export const givenByDefault = (account: Pick<Account, "workspaces">): boolean => account.workspaces === null;

/**
 * The workspaces an account is for once it is on or off in a new one, `id`. Taken out of it, one for every workspace is for every
 * other by name (`all`): there is no other way to say so.
 */
export function workspacesWith(workspaces: string[] | null, id: string, on: boolean, all: readonly string[]): string[] | null {
  if (on) return workspaces && [...new Set([...workspaces, id])];
  return (workspaces ?? all).filter((other) => other !== id);
}
