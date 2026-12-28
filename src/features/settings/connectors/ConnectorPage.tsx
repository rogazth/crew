import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Card } from "../../../kit/Card";
import { ConnectorLogo } from "../../../kit/ConnectorLogo";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { accountsIn, type Entry } from "../../../lib/connectorEntries";
import { useFlows } from "../../../state/connecting";
import { AccountRow } from "./AccountRow";
import { ConnectButton } from "./ConnectButton";
import { Facts } from "./Facts";
import { FlowState } from "./FlowState";
import { letGo } from "./held";
import { back } from "./inside";
import { OwnTools, ToolsToRead } from "./Tools";

/** The page of a connector: what it is, and once it is connected, its accounts and what each can do. */
export function ConnectorPage({ entry }: { entry: Entry }) {
  const accounts = accountsIn(entry.connector);
  const flow = useFlows((flows) => flows[entry.key]);
  // Seen here, it need not stay where it was in the list.
  useEffect(() => letGo, []);
  const on = accounts.length > 0;
  const add = (words: string, main: boolean) => (
    <ConnectButton
      entry={entry}
      label={`${words} to ${entry.name}`}
      button={
        <Button {...(main ? { look: "main" } : { icon: "plus", small: true })} disabled={Boolean(flow) || entry.unavailable !== null}>
          {words}
        </Button>
      }
    />
  );
  return (
    <Page label={entry.name} lands>
      <PageHead title={entry.name} lead={<ConnectorLogo name={entry.name} logo={entry.logo} />} back={back()}>
        {!on && add("Connect", true)}
      </PageHead>
      {entry.about && <p className="mt-2 leading-5 text-pretty wrap-anywhere text-t2 select-text">{entry.about}</p>}
      {!entry.trusted && !on && (
        <p className="mt-2 leading-5 text-pretty text-t2">
          Not made by the service itself. Connect it only if you trust {entry.maker}.
        </p>
      )}
      {entry.unavailable && !on && <p className="mt-2 leading-5 text-t2">It can’t be connected</p>}
      {on ? (
        <PagePart name="Accounts" actions={add("Add account", false)}>
          <Card role="list">
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} name={entry.name} />
            ))}
          </Card>
          <FlowState flowKey={entry.key} name={entry.name} />
        </PagePart>
      ) : (
        flow && (
          <div className="mt-6">
            <FlowState flowKey={entry.key} name={entry.name} />
          </div>
        )
      )}
      {on ? <OwnTools accounts={accounts} /> : entry.tools.length > 0 && <ToolsToRead tools={entry.tools} />}
      <Facts facts={[...(entry.maker ? [["Made by", entry.maker] as const] : []), ["Address", entry.address]]} />
    </Page>
  );
}
