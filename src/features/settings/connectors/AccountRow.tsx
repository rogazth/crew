import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Button } from "../../../kit/Button";
import { ButtonGroup, GroupButton } from "../../../kit/ButtonGroup";
import { CardRow } from "../../../kit/Card";
import { Field } from "../../../kit/Field";
import { Icon } from "../../../kit/Icon";
import { MenuItem } from "../../../kit/Menu";
import { More } from "../../../kit/More";
import { PopCard } from "../../../kit/PopCard";
import { standingOf, whoOf } from "../../../lib/connectorEntries";
import type { ConnectorAccount } from "../../../lib/protocol";
import { reachAgain, removeAccount, renameAccount, setWorkspaces, useAccountProblems } from "../../../state/connectorAccounts";
import { flowOfAccount, useFlows } from "../../../state/connecting";
import { useWorkspaces } from "../../../state/workspaces";
import { FlowState } from "./FlowState";
import { signInHere } from "./held";
import { useAsync } from "./useAsync";
import { WorkspacePicks } from "./WorkspacePicks";
import { placesSaid, wrongWith } from "./words";

/** An account of a connector: who it is, where it is used, and what is done to it. */
export function AccountRow({ account, name }: { account: ConnectorAccount; name: string }) {
  const flowKey = flowOfAccount(account.id);
  const flow = useFlows((flows) => flows[flowKey]);
  const problem = useAccountProblems((state) => state.problems[account.id]);
  const [renaming, setRenaming] = useState(false);
  const [busy, reach] = useAsync(reachAgain);
  const standing = standingOf(account);
  const who = whoOf(account);
  const wrong = wrongWith(account);
  if (renaming) return <Renaming account={account} onDone={() => setRenaming(false)} />;
  return (
    <div role="listitem" className="group/account relative">
      <CardRow name={who} wraps>
        {/* A Crew with one workspace has nowhere else to use it. */}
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
            <Where account={account} who={who} />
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
      {(flow || wrong || problem) && (
        <div className="px-2 pb-2">
          {flow ? (
            <FlowState flowKey={flowKey} name={name} />
          ) : (
            // What its server said is for who asks.
            <p title={account.error ?? undefined} role={standing === "failed" || problem ? "alert" : undefined} className={`text-label wrap-anywhere select-text ${standing === "failed" || problem ? "text-bad" : "text-t3"}`}>
              {problem ?? wrong}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Where({ account, who }: { account: ConnectorAccount; who: string }) {
  const list = useWorkspaces((state) => state.list);
  if (list.length < 2) return null;
  const said = placesSaid(account.workspaces, list);
  return (
    <Popover.Root>
      <Popover.Trigger render={<GroupButton label={`Where ${who} is used: ${said}`} className="max-w-52 min-w-0" />}>
        <span className="truncate">{said}</span>
        <Icon name="chevron-down" size={13} className="text-t3" />
      </Popover.Trigger>
      <PopCard label={`Where ${who} is used`} align="end" className="w-64">
        <WorkspacePicks value={account.workspaces} onChange={(workspaces) => void setWorkspaces(account, workspaces)} />
      </PopCard>
    </Popover.Root>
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
