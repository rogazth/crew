import { useState } from "react";
import { Card, CardRow } from "../../../kit/Card";
import { Fold } from "../../../kit/Fold";
import { Note } from "../../../kit/Note";
import { Select } from "../../../kit/Select";
import { Switch } from "../../../kit/Switch";
import { toolAbout, toolName, whoOf } from "../../../lib/connectorEntries";
import type { ConnectorAccount, ConnectorTool } from "../../../lib/protocol";
import { setTool } from "../../../state/connectorAccounts";

const NAME = "What it can do";

/** What it only reads, and what it changes: the person allows the second with more care. */
function byKind(tools: readonly ConnectorTool[]) {
  return [
    { name: "It can read", tools: tools.filter((tool) => tool.readOnly) },
    { name: "It can change", tools: tools.filter((tool) => !tool.readOnly) },
  ].filter((kind) => kind.tools.length > 0);
}

function Kinds({ tools, end }: { tools: readonly ConnectorTool[]; end?: (tool: ConnectorTool) => React.ReactNode }) {
  return byKind(tools).map((kind) => (
    <section key={kind.name} aria-label={kind.name} className="flex flex-col gap-2">
      <h3 className="text-label text-t3">{kind.name}</h3>
      <Card>
        {kind.tools.map((tool) => (
          <CardRow key={tool.name} name={toolName(tool)} fact={toolAbout(tool)}>
            {end?.(tool)}
          </CardRow>
        ))}
      </Card>
    </section>
  ));
}

/** Before it is connected: only to know. */
export const ToolsToRead = ({ tools }: { tools: readonly ConnectorTool[] }) => (
  <Fold name={NAME}>
    <Kinds tools={tools} />
  </Fold>
);

/** Each account's own, to turn off one by one. */
export function OwnTools({ accounts }: { accounts: readonly ConnectorAccount[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const account = accounts.find(({ id }) => id === picked) ?? accounts[0]!;
  const options = accounts.map((one) => ({ value: one.id, label: whoOf(one) }));
  return (
    <Fold name={NAME} actions={accounts.length > 1 && <Select label="Account" options={options} value={account.id} onChange={setPicked} />}>
      {account.tools.length === 0 && <Note>{account.state === "connected" ? "It has not said yet" : "It says once it is connected"}</Note>}
      <Kinds tools={account.tools} end={(tool) => <Switch label={toolName(tool)} on={!account.toolsOff.includes(tool.name)} onChange={(on) => void setTool(account, tool.name, on)} />} />
    </Fold>
  );
}
