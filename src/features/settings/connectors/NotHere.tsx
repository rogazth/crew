import { Button } from "../../../kit/Button";
import { Empty } from "../../../kit/Empty";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Waiting } from "../../../kit/Waiting";
import { awayOf, useAway } from "../../../state/away";
import { reloadConnectorList, useConnectorList } from "../../../state/connectorList";

/** Why there are none to show: they are kept somewhere that can't be asked now. */
export function NotHere() {
  const { state, where, keeper } = useConnectorList();
  const away = useAway(state === "off" ? [keeper] : []);
  const plug = <Icon name="connectors" size={20} />;
  return (
    <Page label="Connectors">
      <PageHead title="Connectors" />
      {state === "loading" && <Waiting />}
      {state === "failed" && (
        <Empty of="page" lead={plug} title="Could not load your connectors">
          <Button onClick={() => void reloadConnectorList()}>Try again</Button>
        </Empty>
      )}
      {(state === "off" || state === "away") && (
        <Empty of="page" lead={plug} title={away !== null ? (awayOf(keeper) === "off" ? `${where} keeps your connectors, and is off` : away) : `Your connectors are kept on ${where}, which can’t be reached`}>
          <Button onClick={() => void reloadConnectorList()}>Try again</Button>
        </Empty>
      )}
    </Page>
  );
}
