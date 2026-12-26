import { create } from "zustand";
import { keyOfConnector, placeOf, type Entry, type Place } from "../../../lib/connectorEntries";
import type { ConnectorAccount } from "../../../lib/protocol";
import { listNow } from "../../../state/connectorList";
import { connect, signInAgain } from "../../../state/connecting";

/** Where the lines that something was done to were then: they stay there until the person looks for something else, so none goes from under the pointer. */
export const useHeld = create<Record<string, Place>>()(() => ({}));
export const letGo = () => useHeld.setState({}, true);
const hold = (key: string, at: Place) => useHeld.setState((held) => (key in held ? held : { [key]: at }));

export function connectHere(entry: Entry, how: Parameters<typeof connect>[1]) {
  hold(entry.key, placeOf(entry));
  connect(entry.source, how);
}

export function signInHere(account: ConnectorAccount) {
  const connector = listNow().connectors.find(({ id }) => id === account.connectorId);
  if (connector) hold(keyOfConnector(connector), "needs");
  signInAgain(account);
}
