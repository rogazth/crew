import { create } from "zustand";
import { accountsIn } from "../lib/connectorEntries";
import type { ConnectorAccount } from "../lib/protocol";
import { attemptsIn } from "./attempts";
import { ask, connectorOf, dropConnector, editAccount, putAccount } from "./connectorList";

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
