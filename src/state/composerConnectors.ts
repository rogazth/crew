import { client } from "../lib/client";
import { accountsOf, workspacesWith } from "../lib/connectors";
import { PRETENDS } from "../lib/pretend";
import type { Connector } from "../lib/protocol";
import type { Workspace } from "../lib/types";
import { keeperOf, readConnectors } from "./connectors";
import * as acted from "./connectors.pretend";

/** Turns an account on or off in a workspace. In the others it stays as it is. */
export async function turnAccount(envId: string, workspaceId: string, accountId: string, on: boolean) {
  const keeper = keeperOf(envId);
  // As it is now: another window may have changed it since it was read.
  const [connectors, listed, kept] = await Promise.all([
    client.request<Connector[]>("connectors_list", {}, keeper),
    client.request<Workspace[]>("workspace_list"),
    client.request<Workspace[]>("workspace_list", {}, keeper),
  ]);
  const account = accountsOf([...connectors, ...(PRETENDS ? acted.actedOn(keeper) : [])], () => true).find((one) => one.id === accountId);
  if (!account) return readConnectors(envId);
  const all = [...new Set([...listed, ...kept].map((workspace) => workspace.id))];
  const said = { accountId, workspaces: workspacesWith(account.workspaces, workspaceId, on, all) };
  if (PRETENDS && acted.isActed(accountId)) acted.answer(keeper, "account_workspaces_set", said);
  else await client.request("account_workspaces_set", said, keeper);
  await readConnectors(envId);
}
