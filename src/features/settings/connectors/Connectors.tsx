import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Empty } from "../../../kit/Empty";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Waiting } from "../../../kit/Waiting";
import { envOf } from "../../../lib/client/registry";
import { entriesOf } from "../../../lib/connectorEntries";
import { watchAgentConnectors } from "../../../state/agentConnectors";
import { lookInCatalog, useCatalog } from "../../../state/connectorCatalog";
import { reloadConnectorList, useConnectorList, watchConnectorList } from "../../../state/connectorList";
import { goInSettings, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { AgentConnectorPage } from "./AgentConnectorPage";
import { ConnectorList } from "./ConnectorList";
import { ConnectorPage } from "./ConnectorPage";
import { AGENTS, OWN } from "./inside";
import { forgetLook, useLook } from "./look";
import { OwnPage } from "./OwnPage";

/** What the person's agents can use: the list, or the page of one. */
export default function Connectors() {
  const inside = useSettings((state) => state.inside);
  const asked = useSettings((state) => state.envId);
  const activeId = useWorkspaces((state) => state.activeId);
  const envId = asked ?? (activeId ? envOf(activeId) : null);
  useEffect(() => (envId ? watchConnectorList(envId) : undefined), [envId]);
  useEffect(() => watchAgentConnectors(), []);
  useEffect(() => forgetLook, []);
  const state = useConnectorList((list) => list.state);
  // Whoever keeps the accounts may be asked for the catalog too.
  useEffect(() => {
    if (state === "ready") lookInCatalog(useLook.getState().text);
  }, [state]);
  if (state !== "ready") return <NotHere />;
  if (inside === null) return <ConnectorList />;
  if (inside === OWN) return <OwnPage />;
  return inside.startsWith(AGENTS) ? <AgentConnectorPage key={inside} id={inside.slice(AGENTS.length)} /> : <One key={inside} id={inside} />;
}

function One({ id }: { id: string }) {
  const connectors = useConnectorList((list) => list.connectors);
  const builtins = useConnectorList((list) => list.builtins);
  const seen = useCatalog((catalog) => catalog.seen);
  const looking = useCatalog((catalog) => catalog.state === "looking");
  const entry = entriesOf({ connectors, builtins, servers: Object.values(seen) }).get(id);
  // Taken out from somewhere else, or an address that was only ever tried: there is only the list to show.
  const gone = !entry && !looking;
  useEffect(() => {
    if (gone) goInSettings(null);
  }, [gone]);
  return entry ? <ConnectorPage entry={entry} /> : null;
}

/** Why there are none to show: they are kept somewhere that can't be asked now. */
function NotHere() {
  const { state, where } = useConnectorList();
  const plug = <Icon name="connectors" size={20} />;
  return (
    <Page label="Connectors">
      <PageHead title="Connectors" />
      {state === "loading" && <Waiting />}
      {state === "failed" && (
        <Empty lead={plug} title="Could not load your connectors">
          <Button small className="mt-3" onClick={() => void reloadConnectorList()}>
            Try again
          </Button>
        </Empty>
      )}
      {state === "off" && (
        <Empty lead={plug} title={`${where} is off`}>
          <p>It keeps your connectors</p>
        </Empty>
      )}
      {state === "away" && (
        <Empty lead={plug} title={`Your connectors are kept on ${where}`}>
          <p>This window can’t reach it</p>
        </Empty>
      )}
    </Page>
  );
}
