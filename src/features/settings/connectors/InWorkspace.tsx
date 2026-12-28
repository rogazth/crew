import { useEffect, useState } from "react";
import { AddCard } from "../../../kit/AddCard";
import { AppGroup, AppRow, AppRows } from "../../../kit/AppRow";
import { AskFirst } from "../../../kit/AskFirst";
import { Button } from "../../../kit/Button";
import { ConnectorLogo } from "../../../kit/ConnectorLogo";
import { Empty } from "../../../kit/Empty";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { envOf } from "../../../lib/client/registry";
import { accountsIn, entriesOf, groupsOf, standingOf, whoOf, type Entry } from "../../../lib/connectorEntries";
import { leftKey } from "../../../lib/left";
import type { ConnectorAccount } from "../../../lib/protocol";
import { flowOfAccount, useFlows } from "../../../state/connecting";
import { turnIn, useAccountProblems } from "../../../state/connectorAccounts";
import { lookInCatalog, useCatalog } from "../../../state/connectorCatalog";
import { useConnectorList, watchConnectorList } from "../../../state/connectorList";
import { goInSettings, openForWorkspace, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { ConnectorRow } from "./ConnectorRow";
import { letGo } from "./held";
import { NotHere } from "./NotHere";
import { One } from "./One";
import { Going, Mend } from "./RowEnd";
import { FLOW_WORDS, isIn, staysOf, wrongWith } from "./words";

/** An account, and what it is of. */
type Held = { entry: Entry; account: ConnectorAccount };

const wants = ({ account }: Held) => ["out", "failed"].includes(standingOf(account));
/** How many of the popular ones are shown before all there is. */
const FEW = 8;

/** Settings' Connectors, seen from one workspace: the accounts it uses. */
export default function InWorkspace({ workspaceId }: { workspaceId: string }) {
  const envId = envOf(workspaceId);
  // As it goes, what is open is of the app’s own settings.
  const inside = useSettings((state) => (state.of === "workspace" ? state.inside : null));
  const state = useConnectorList((list) => list.state);
  useEffect(() => watchConnectorList(envId, true), [envId]);
  useEffect(() => {
    if (state === "ready") lookInCatalog("");
  }, [state]);
  useEffect(() => letGo, []);
  if (state !== "ready") return <NotHere />;
  return inside === null ? <Used workspaceId={workspaceId} envId={envId} /> : <One key={inside} id={inside} />;
}

function Used({ workspaceId, envId }: { workspaceId: string; envId: string }) {
  const connectors = useConnectorList((list) => list.connectors);
  const builtins = useConnectorList((list) => list.builtins);
  const { servers, query, seen } = useCatalog();
  const from = useSettings((settings) => settings.from);
  const [problem, setProblem] = useState<string | null>(null);

  const all: Held[] = [...entriesOf({ connectors, builtins, servers: Object.values(seen) }).values()]
    .flatMap((entry) => accountsIn(entry.connector).map((account) => ({ entry, account })))
    .sort((a, b) => a.entry.name.localeCompare(b.entry.name) || whoOf(a.account).localeCompare(whoOf(b.account)));
  const [used, others] = [all.filter(({ account }) => isIn(account, workspaceId)), all.filter(({ account }) => !isIn(account, workspaceId))];
  const groups = [
    { name: "Needs you", list: used.filter(wants) },
    { name: "Connected", list: used.filter((one) => !wants(one)) },
  ].filter(({ list }) => list.length > 0);
  const popular = all.length > 0 || query !== "" ? [] : (groupsOf({ connectors, builtins, servers }, { show: "available", query: "", found: false, held: {} }).find(({ name }) => name === "Popular")?.entries.slice(0, FEW) ?? []);

  const goNew = () => openForWorkspace(workspaceId, "connectors", envId);
  const put = async (id: string) => {
    setProblem(null);
    const { account } = others.find((one) => one.account.id === id)!;
    if (!(await turnIn(account, workspaceId, true))) setProblem(useAccountProblems.getState().problems[id] ?? null);
  };
  const add = (
    <AddCard
      hint="Search connectors"
      rows={others.map(({ entry, account }) => ({ id: account.id, picture: <ConnectorLogo name={entry.name} logo={entry.logo} />, name: entry.name, line: whoOf(account) }))}
      ways={[{ icon: "connectors", name: "New connector", go: goNew }]}
      onAdd={(id) => void put(id)}
    />
  );
  return (
    <Page label="Connectors" of={leftKey("settings", "connectors")} lands>
      <PageHead title="Connectors">{used.length > 0 && add}</PageHead>
      {problem && (
        <p role="alert" className="mt-3 text-label wrap-anywhere text-bad">
          {problem}
        </p>
      )}
      {used.length === 0 && popular.length === 0 && (
        <Empty of="page" lead={<Icon name="connectors" />} title={all.length > 0 ? "No connectors here yet" : "Nothing connected yet"}>
          {add}
        </Empty>
      )}
      {(groups.length > 0 || popular.length > 0) && (
        <div className="flex flex-col pt-7">
          {groups.map(({ name, list }) => (
            <AppGroup key={name} name={name}>
              <AppRows label={name}>
                {list.map(({ entry, account }) => (
                  <UsedRow key={account.id} entry={entry} account={account} workspaceId={workspaceId} from={from === entry.key || from === account.id} />
                ))}
              </AppRows>
            </AppGroup>
          ))}
          {popular.length > 0 && (
            <AppGroup name="Popular">
              <AppRows label="Popular">
                {popular.map((entry) => (
                  <ConnectorRow key={entry.key} entry={entry} from={from === entry.key} />
                ))}
              </AppRows>
              <Button small className="mt-4 self-center" onClick={goNew}>
                Show all
              </Button>
            </AppGroup>
          )}
        </div>
      )}
    </Page>
  );
}

function UsedRow({ entry, account, workspaceId, from }: Held & { workspaceId: string; from: boolean }) {
  const flowKey = flowOfAccount(account.id);
  const flow = useFlows((flows) => flows[flowKey]);
  const problem = useAccountProblems((state) => state.problems[account.id]);
  const workspaces = useWorkspaces((state) => state.list);
  const open = () => goInSettings(entry.key);
  const going = flow && flow.stage !== "failed" ? flow.stage : null;
  const failed = flow?.stage === "failed" ? (flow.problem ?? FLOW_WORDS.failed) : null;
  const who = whoOf(account);
  const wrong = wrongWith(account);
  const place = workspaces.find(({ id }) => id === workspaceId)?.name ?? "this workspace";
  return (
    <AppRow
      logo={<ConnectorLogo name={entry.name} logo={entry.logo} />}
      name={entry.name}
      line={failed ?? (going ? FLOW_WORDS[going] : wrong ? `${wrong}, ${who}` : who)}
      bad={failed !== null || (!going && standingOf(account) === "failed")}
      from={from}
      onOpen={open}
    >
      {going ? (
        <Going flowKey={flowKey} stage={going} name={entry.name} onOpen={open} />
      ) : (
        <>
          {wants({ entry, account }) && <Mend account={account} name={entry.name} />}
          <AskFirst icon="x" label={`Remove ${entry.name}, ${who}`} question={`Remove ${entry.name} from ${place}?`} fact={staysOf(account, workspaceId, workspaces)} yes="Remove" problem={problem} onYes={() => turnIn(account, workspaceId, false)} />
        </>
      )}
    </AppRow>
  );
}
