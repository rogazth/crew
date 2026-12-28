import { useEffect } from "react";
import { envOf } from "../../../lib/client/registry";
import { PRETENDS } from "../../../lib/pretend";
import { watchAgentConnectors } from "../../../state/agentConnectors";
import { lookInCatalog } from "../../../state/connectorCatalog";
import { useConnectorList, watchConnectorList } from "../../../state/connectorList";
import { useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { AgentConnectorPage } from "./AgentConnectorPage";
import { ConnectorList } from "./ConnectorList";
import { useErrand } from "./errand";
import { AGENTS, OWN } from "./inside";
import { forgetLook, useLook } from "./look";
import { NotHere } from "./NotHere";
import { One } from "./One";
import { OwnPage } from "./OwnPage";
import { PickerLook } from "./PickerLook";

/** What the person's agents can use: the list, or the page of one. */
export default function Connectors() {
  const inside = useSettings((state) => state.inside);
  const asked = useSettings((state) => state.envId);
  const activeId = useWorkspaces((state) => state.activeId);
  const envId = asked ?? (activeId ? envOf(activeId) : null);
  // For a workspace, only those it could use.
  const only = useSettings((state) => state.errand !== null);
  useEffect(() => (envId ? watchConnectorList(envId, only) : undefined), [envId, only]);
  useErrand();
  useEffect(() => watchAgentConnectors(), []);
  useEffect(() => forgetLook, []);
  const state = useConnectorList((list) => list.state);
  // Whoever keeps the accounts may be asked for the catalog too.
  useEffect(() => {
    if (state === "ready") lookInCatalog(useLook.getState().text);
  }, [state]);
  if (state !== "ready") return <NotHere />;
  return (
    <>
      <Shown inside={inside} />
      {PRETENDS && <PickerLook />}
    </>
  );
}

function Shown({ inside }: { inside: string | null }) {
  if (inside === null) return <ConnectorList />;
  if (inside === OWN) return <OwnPage />;
  return inside.startsWith(AGENTS) ? <AgentConnectorPage key={inside} id={inside.slice(AGENTS.length)} /> : <One key={inside} id={inside} />;
}
