import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Note } from "../../../kit/Note";
import { Page, PageHead } from "../../../kit/Page";
import { Switch } from "../../../kit/Switch";
import { Waiting } from "../../../kit/Waiting";
import { envOf } from "../../../lib/client/registry";
import type { Account } from "../../../lib/connectors";
import { failureText } from "../../../lib/failure";
import { turnAccount } from "../../../state/composerConnectors";
import { keeperOf, readConnectors, useConnectors } from "../../../state/connectors";
import { openSettings } from "../../../state/settings";
import { ConnectorLogo } from "../ConnectorLogo";
import { useWanted } from "./useWanted";

/** Which of the accounts signed in a workspace uses. They are signed in to in the app's own settings. */
export function Connectors({ workspaceId }: { workspaceId: string }) {
  const envId = envOf(workspaceId);
  const accounts = useConnectors((state) => state[keeperOf(envId)]);
  // What was asked for, until it is done.
  const { wanted, during } = useWanted();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => void readConnectors(envId), [envId]);
  const isOn = ({ id, workspaces }: Account) => wanted[id] ?? (workspaces === null || workspaces.includes(workspaceId));
  const turn = (account: Account, on: boolean) => {
    setProblem(null);
    void during(account.id, on, () => turnAccount(envId, workspaceId, account.id, on).catch((failure: unknown) => setProblem(failureText(failure))));
  };
  return (
    <Page label="Connectors">
      <PageHead title="Connectors">
        <Button icon="plus" onClick={() => openSettings("connectors", envId)}>
          Connect another
        </Button>
      </PageHead>
      {!accounts && <Waiting />}
      {accounts && (
        <div className="mt-5 flex flex-col gap-4">
          {problem && (
            <p role="alert" className="text-label text-bad wrap-anywhere">
              {problem}
            </p>
          )}
          {accounts.list.length === 0 && <Note>{accounts.problem ?? "Nothing connected yet"}</Note>}
          <Card>
            {accounts.list.map((account) => (
              <CardRow key={account.id} lead={{ logo: <ConnectorLogo name={account.connector} logo={account.logo} size={16} /> }} name={account.connector} fact={account.who}>
                <Switch
                  label={`${account.connector}, ${account.who}`}
                  title={account.workspaces === null ? "Turned off here, it won’t be on by itself in workspaces you make later" : undefined}
                  on={isOn(account)}
                  disabled={account.id in wanted}
                  onChange={(on) => turn(account, on)}
                />
              </CardRow>
            ))}
          </Card>
        </div>
      )}
    </Page>
  );
}
