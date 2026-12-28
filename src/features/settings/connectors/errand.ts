import { useEffect } from "react";
import { accountsIn } from "../../../lib/connectorEntries";
import type { ConnectorAccount } from "../../../lib/protocol";
import { useConnectorList, type ConnectorList } from "../../../state/connectorList";
import { backToWorkspace, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { isIn } from "./words";

/** The workspace what is connected here is for, unless the person says another: the one whose settings are open, or were as they came for something new. */
const workspaceNow = (): string | null => {
  const { of, errand } = useSettings.getState();
  return of === "workspace" ? useWorkspaces.getState().activeId : errand;
};
export const placesAtFirst = (): string[] | null => {
  const id = workspaceNow();
  return id === null ? null : [id];
};

const accountsNow = ({ connectors }: ConnectorList): ConnectorAccount[] => connectors.flatMap(accountsIn);

/** Come for something new for a workspace: once it is connected, and that workspace has it, the person is taken back to it. */
export function useErrand() {
  const errand = useSettings((state) => state.errand);
  useEffect(() => {
    if (errand === null) return;
    return useConnectorList.subscribe((now, before) => {
      if (now.connectors === before.connectors || before.state !== "ready" || now.keeper !== before.keeper) return;
      const known = new Set(accountsNow(before).map(({ id }) => id));
      const made = accountsNow(now).find((account) => !known.has(account.id) && isIn(account, errand));
      if (made) backToWorkspace(made.id);
    });
  }, [errand]);
}
