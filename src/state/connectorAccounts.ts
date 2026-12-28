import { create } from "zustand";
import { accountsIn } from "../lib/connectorEntries";
import type { ConnectorAccount } from "../lib/protocol";
import { PRETENDS } from "../lib/pretend";
import { attemptsIn } from "./attempts";
import { turnAccount } from "./composerConnectors";
import * as acted from "./connectors.pretend";
import { ask, connectorOf, dropConnector, editAccount, listNow, putAccount } from "./connectorList";

/** What went wrong with what was last done to an account, by its id. */
export const useAccountProblems = create<{ problems: Record<string, string> }>()(() => ({ problems: {} }));
const { attempt, forget } = attemptsIn(useAccountProblems);
export const forgetAccountProblem = forget;

/** Shown at once, and put back if it is refused: only what this changed, and only if nothing changed it since. */
function change<Key extends "workspaces" | "label" | "toolsOff">(account: ConnectorAccount, key: Key, value: ConnectorAccount[Key], method: string, params: object) {
  const before = account[key];
  editAccount(account.id, (held) => ({ ...held, [key]: value }));
  return attempt(account.id, async () => {
    try {
      await ask(method, { accountId: account.id, ...params });
    } catch (failure) {
      editAccount(account.id, (held) => (JSON.stringify(held[key]) === JSON.stringify(value) ? { ...held, [key]: before } : held));
      throw failure;
    }
  });
}

/** The workspaces it is for: null is every one, those to come too. */
export const setWorkspaces = (account: ConnectorAccount, workspaces: string[] | null) => change(account, "workspaces", workspaces, "account_workspaces_set", { workspaces });
/** On or off in one workspace. In the others it stays as it is. */
export const turnIn = ({ id }: ConnectorAccount, workspaceId: string, on: boolean) => attempt(id, async () => {
    const { keeper } = listNow();
    await turnAccount(keeper, workspaceId, id, on);
    // Nobody says it of one that is acted out.
    if (PRETENDS && acted.isActed(id)) putAccount(acted.actedOn(keeper).flatMap(({ accounts }) => accounts).find((one) => one.id === id)!);
  });
export const renameAccount = (account: ConnectorAccount, label: string) => change(account, "label", label, "account_rename", { label });
export const setTool = (account: ConnectorAccount, tool: string, on: boolean) =>
  change(account, "toolsOff", on ? account.toolsOff.filter((name) => name !== tool) : [...account.toolsOff.filter((name) => name !== tool), tool], "tool_set", { tool, on });

/** Tries to reach it now. */
export const reachAgain = ({ id }: ConnectorAccount) => attempt(id, async () => putAccount(await ask<ConnectorAccount>("account_refresh", { accountId: id })));

/** Signs it out and forgets it. The last one takes the connector with it: it is not connected any more. */
export const removeAccount = ({ id }: ConnectorAccount) =>
  attempt(id, async () => {
    const connector = connectorOf(id);
    if (connector && accountsIn(connector).every((account) => account.id === id)) {
      await ask("connector_remove", { connectorId: connector.id });
      return dropConnector(connector.id);
    }
    await ask("account_remove", { accountId: id });
    editAccount(id, () => null);
  });
