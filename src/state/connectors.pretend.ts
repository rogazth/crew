import { create as store } from "zustand";
import type { Connector, ConnectorAccount } from "../lib/protocol";
import { persist } from "./persist";

/**
 * Acted out: connectors that ask for a key, on a machine whose crewd takes none. They are kept by this window alone, under one key of localStorage, and
 * no agent can use them. The key itself is let go of as it is given. Only what reads the connectors asks for it.
 */
type Held = { on: Record<string, Connector[]> };
const useActed = /*#__PURE__*/ (() => store<Held>()(persist((): Held => ({ on: {} }), { name: "crew:acted-connectors" })))();
const MARK = "acted ";

export const actedOn = (keeper: string): Connector[] => useActed.getState().on[keeper] ?? [];
export const isActed = (id: unknown): boolean => typeof id === "string" && id.startsWith(MARK);

const change = (keeper: string, to: (list: Connector[]) => Connector[]) => useActed.setState(({ on }) => ({ on: { ...on, [keeper]: to(on[keeper] ?? []) } }));

/** One that was given a key, as if it had been taken. */
export function connectActed(keeper: string, like: Connector, workspaces: string[] | null): Connector {
  const id = MARK + crypto.randomUUID();
  const account = { id: MARK + crypto.randomUUID(), connectorId: id, label: "Account 1", identity: null, state: "connected", error: null, tools: [], toolsOff: [], workspaces, createdAt: Date.now() } as unknown as ConnectorAccount;
  const made: Connector = { ...like, id, accounts: [account] };
  change(keeper, (list) => [...list, made]);
  return made;
}

type Asked = { accountId?: string; connectorId?: string; workspaces?: string[] | null; label?: string; tool?: string; on?: boolean };

/** What that machine would have answered of one of them. */
export function answer(keeper: string, method: string, { accountId, connectorId, workspaces = null, label, tool, on }: Asked): unknown {
  const edit = (to: Partial<ConnectorAccount>) => change(keeper, (list) => list.map((one) => ({ ...one, accounts: one.accounts.map((account) => (account.id === accountId ? { ...account, ...to } : account)) })));
  const now = actedOn(keeper).flatMap(({ accounts }) => accounts).find(({ id }) => id === accountId);
  if (method === "connector_remove") change(keeper, (list) => list.filter(({ id }) => id !== connectorId));
  else if (method === "account_remove") change(keeper, (list) => list.map((one) => ({ ...one, accounts: one.accounts.filter(({ id }) => id !== accountId) })));
  else if (method === "account_workspaces_set") edit({ workspaces });
  else if (method === "account_rename") edit({ label: label! });
  else if (method === "tool_set") edit({ toolsOff: on ? (now?.toolsOff ?? []).filter((name) => name !== tool) : [...(now?.toolsOff ?? []), tool!] });
  // It signs in with a key and in no other way.
  else if (method === "connector_connect") throw new Error("It publishes no sign-in metadata");
  else if (method === "connector_key_set") {
    if (now) return now;
    const more = { ...actedOn(keeper).find(({ id }) => id === connectorId)!.accounts[0]!, id: MARK + crypto.randomUUID(), label: "Another account", workspaces };
    change(keeper, (list) => list.map((one) => (one.id === connectorId ? { ...one, accounts: [...one.accounts, more] } : one)));
    return more;
  }
  return now ?? null;
}
