import { create } from "zustand";
import { client } from "../lib/client";
import { centralOf, getLinks, LOCAL } from "../lib/client/registry";
import { accountsIn as signedIn, keyOfConnector, standingOf } from "../lib/connectorEntries";
import { accountsOf, givenByDefault, wholeConnector, workspacesWith, type Account } from "../lib/connectors";
import { PRETENDS } from "../lib/pretend";
import type { Connector, VaultStatus } from "../lib/protocol";
import type { Workspace } from "../lib/types";
import * as acted from "./connectors.pretend";

/** The accounts signed in to each connector, on the machine that keeps them. */
export type Accounts = {
  list: Account[];
  /** Those that can't be used until something is done. */
  lost: LostAccount[];
  /** The key of the connector each is of, by its id. */
  keys: Record<string, string>;
  /** Why they are not here to change. */
  problem: string | null;
};

/** `out`: signed out. `failed`: it does not answer. `waits`: for another machine. */
export type LostAccount = Account & { standing: "out" | "failed" | "waits" };

/** By the machine that keeps them; none until it has been asked. */
export const useConnectors = create<Record<string, Accounts>>()(() => ({}));

/** The machines that said their accounts are on another one this window has a link to, with no list of workspaces to tell it by. */
const keptOn = new Map<string, string>();

/** Who keeps the accounts that machine's chats use. */
export function keeperOf(envId: string): string {
  const keeper = centralOf(envId) ?? envId;
  return keptOn.get(keeper) ?? keeper;
}

const statusOf = (envId: string) => client.request<VaultStatus>("vault_status", {}, envId);

/** The same, once it was asked. `away`: they are on a machine this window has no link to, by its name. */
export async function findKeeper(envId: string): Promise<{ keeper: string; away: string | null }> {
  const keeper = keeperOf(envId);
  const { holds, vaultAddress, vaultName } = await statusOf(keeper);
  if (holds) return { keeper, away: null };
  const link = getLinks().find(({ host, port }) => host && `${host}:${port}` === vaultAddress);
  const found = link?.id ?? ((await statusOf(LOCAL).catch(() => null))?.listening === vaultAddress && vaultAddress ? LOCAL : keeper);
  if (found === keeper) return { keeper, away: vaultName ?? "another machine" };
  keptOn.set(centralOf(envId) ?? envId, found);
  return { keeper: found, away: null };
}

const readAll = async (keeper: string) => [...(await client.request<Connector[]>("connectors_list", {}, keeper)), ...(PRETENDS ? acted.actedOn(keeper) : [])].map(wholeConnector);

function accountsIn(connectors: Connector[]): Pick<Accounts, "list" | "lost" | "keys"> {
  const held = connectors.flatMap((connector) => signedIn(connector).map((account) => ({ account, key: keyOfConnector(connector) })));
  const standings = new Map(held.map(({ account }) => [account.id, standingOf(account)]));
  const lost = accountsOf(connectors, ({ id, state }) => standings.has(id) && state !== "connected");
  return {
    list: accountsOf(connectors),
    lost: lost.map((account) => ({ ...account, standing: standings.get(account.id) as LostAccount["standing"] })),
    keys: Object.fromEntries(held.map(({ account, key }) => [account.id, key])),
  };
}

const NONE = { list: [], lost: [], keys: {} };

export async function readConnectors(envId: string) {
  const put = (accounts: Accounts) => useConnectors.setState({ [keeperOf(envId)]: accounts });
  try {
    const { keeper, away } = await findKeeper(envId);
    // Kept by a machine this window has no link to, they are not changed from here.
    put(away === null ? { ...accountsIn(await readAll(keeper)), problem: null } : { ...NONE, problem: `Your connectors are kept on ${away}` });
  } catch {
    // What was known stays.
    if (!useConnectors.getState()[keeperOf(envId)]?.list.length) put({ ...NONE, problem: "Could not load your connectors" });
  }
}

/** Nobody says when an account changes, and it seldom does: going from chat to chat does not ask again within this. */
const AGAIN_MS = 60_000;
const asked = new Map<string, number>();

/** For what shows them all the time. What opens to change them reads them (`readConnectors`). */
export function keepConnectors(envId: string) {
  const keeper = keeperOf(envId);
  const known = useConnectors.getState()[keeper]?.problem === null;
  if (known && Date.now() - (asked.get(keeper) ?? -Infinity) < AGAIN_MS) return;
  asked.set(keeper, Date.now());
  void readConnectors(envId);
}

/** Turns accounts on or off in a workspace just made. What the others have stays as it is. */
export async function bindWorkspace(envId: string, workspaceId: string, wanted: Record<string, boolean>) {
  const keeper = keeperOf(envId);
  // As they are now: another window may have changed them since they were read.
  const [accounts, listed, kept] = await Promise.all([
    readAll(keeper).then((connectors) => accountsOf(connectors)),
    client.request<Workspace[]>("workspace_list"),
    client.request<Workspace[]>("workspace_list", {}, keeper),
  ]);
  const all = [...new Set([...listed, ...kept].map((workspace) => workspace.id))];
  for (const account of accounts) {
    const on = wanted[account.id];
    if (on === undefined || on === givenByDefault(account)) continue;
    await client.request("account_workspaces_set", { accountId: account.id, workspaces: workspacesWith(account.workspaces, workspaceId, on, all) }, keeper);
  }
}
