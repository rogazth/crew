import { useEffect } from "react";
import { entriesOf } from "../../../lib/connectorEntries";
import { useCatalog } from "../../../state/connectorCatalog";
import { useConnectorList } from "../../../state/connectorList";
import { goInSettings } from "../../../state/settings";
import { ConnectorPage } from "./ConnectorPage";

/** The page of the one with that key. */
export function One({ id }: { id: string }) {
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
