import { useState } from "react";
import { Button } from "../../../kit/Button";
import { ButtonGroup } from "../../../kit/ButtonGroup";
import { CardRow } from "../../../kit/Card";
import { Field } from "../../../kit/Field";
import { MenuItem } from "../../../kit/Menu";
import { More } from "../../../kit/More";
import { WorkspacesButton } from "../../../kit/WorkspacesButton";
import { standingOf, whoOf } from "../../../lib/connectorEntries";
import type { ConnectorAccount } from "../../../lib/protocol";
import { flipWorkspace } from "../../../lib/workspaceRows";
import { reachAgain, removeAccount, renameAccount, setWorkspaces, useAccountProblems } from "../../../state/connectorAccounts";
import { flowOfAccount, useFlows } from "../../../state/connecting";
import { useWorkspaceRows } from "../../../state/workspaceRows";
import { FlowState } from "./FlowState";
import { signInHere } from "./held";
import { useAsync } from "./useAsync";
import { wrongWith } from "./words";

/** An account of a connector: who it is, where it is used, and what is done to it. */
export function AccountRow({ account, name }: { account: ConnectorAccount; name: string }) {
  const flowKey = flowOfAccount(account.id);
  const flow = useFlows((flows) => flows[flowKey]);
  const problem = useAccountProblems((state) => state.problems[account.id]);
  const workspaces = useWorkspaceRows();
  const [renaming, setRenaming] = useState(false);
  const [busy, reach] = useAsync(reachAgain);
  const standing = standingOf(account);
  const who = whoOf(account);
  const wrong = flow ? null : (problem ?? wrongWith(account));
  const bad = standing === "failed" || Boolean(problem);
  if (renaming) return <Renaming account={account} onDone={() => setRenaming(false)} />;
  return (
    <div role="listitem" className="group/account relative">
      <CardRow
        name={who}
        wraps
        bad={bad}
        fact={
          wrong && (
            // All of it is read, and what its server said is for who asks.
            <span title={account.error ?? undefined} role={bad ? "alert" : undefined} className="block whitespace-normal wrap-anywhere select-text">
              {wrong}
            </span>
          )
        }
      >
        <span className="flex flex-none items-center gap-2">
          {!flow && standing === "out" && (
            <Button small look="main" onClick={() => signInHere(account)}>
              Sign in
            </Button>
          )}
          {!flow && standing === "failed" && (
            <Button small busy={busy} onClick={() => void reach(account)}>
              Try again
            </Button>
          )}
          <ButtonGroup>
            <WorkspacesButton of={who} workspaces={workspaces} chosen={account.workspaces} onPick={(id) => void setWorkspaces(account, flipWorkspace(account.workspaces, id, workspaces))} />
            <More of={who} verb="Remove" problem={problem} onRemove={() => removeAccount(account)}>
              <MenuItem icon="restart" disabled={Boolean(flow)} onClick={() => signInHere(account)}>
                Sign in again
              </MenuItem>
              {/* Its service says who it is, or the person does. */}
              {account.identity === null && (
                <MenuItem icon="edit" onClick={() => setRenaming(true)}>
                  Rename
                </MenuItem>
              )}
            </More>
          </ButtonGroup>
        </span>
      </CardRow>
      <span aria-hidden className="absolute inset-x-2 top-0 h-px bg-line group-first/account:hidden" />
      {flow && (
        <div className="px-2 pb-2">
          <FlowState flowKey={flowKey} name={name} />
        </div>
      )}
    </div>
  );
}

function Renaming({ account, onDone }: { account: ConnectorAccount; onDone: () => void }) {
  const [label, setLabel] = useState(account.label);
  const save = () => {
    if (label.trim() && label.trim() !== account.label) void renameAccount(account, label.trim());
    onDone();
  };
  return (
    <div role="listitem" className="flex min-h-11 items-center px-1.5">
      <Field
        autoFocus
        aria-label="Name"
        maxLength={80}
        className="flex-1"
        value={label}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setLabel(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
          event.preventDefault();
          if (event.key === "Enter") save();
          else onDone();
        }}
      />
    </div>
  );
}
