import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { Field } from "../../../kit/Field";
import { Form, FormButtons, FormField } from "../../../kit/Form";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Popover } from "@base-ui/react/popover";
import { PopCard } from "../../../kit/PopCard";
import { FIELD, FIELD_MORE } from "../../../kit/popup";
import { WorkspaceLine } from "../../../kit/WorkspaceLine";
import { WorkspacePicker } from "../../../kit/WorkspacePicker";
import { accountsIn, addressIn, keyOfConnector, keyOfSource, nameOfAddress } from "../../../lib/connectorEntries";
import { flipWorkspace, placesSaid } from "../../../lib/workspaceRows";
import { connect, leave, useFlows } from "../../../state/connecting";
import { useConnectorList } from "../../../state/connectorList";
import { goInSettings } from "../../../state/settings";
import { useWorkspaceRows } from "../../../state/workspaceRows";
import { placesAtFirst } from "./errand";
import { FlowState } from "./FlowState";
import { back } from "./inside";

/** One the person has the address of. What it asks for to connect, a sign in or a key, shows once it says. */
export function OwnPage() {
  const [typed, setTyped] = useState("");
  const [name, setName] = useState("");
  const [workspaces, setWorkspaces] = useState(placesAtFirst);
  const url = addressIn(typed);
  const key = url ? keyOfSource({ kind: "address", url, name: null }) : "";
  const flow = useFlows((flows) => flows[key]);
  const there = useConnectorList((list) => list.connectors.some((one) => keyOfConnector(one) === key && accountsIn(one).length > 0));
  // Connected, or it was already: its own page has the rest.
  useEffect(() => {
    if (there && !flow) goInSettings(key);
  }, [there, flow, key]);
  const fallback = url ? nameOfAddress(url) : "";
  const locked = flow !== undefined && flow.stage !== "failed";
  const go = () => {
    if (!url || locked || workspaces?.length === 0) return;
    if (flow) leave(key);
    connect({ kind: "address", url, name: name.trim() || fallback }, { workspaces });
  };
  return (
    <Page label="Add your own">
      <PageHead title="Add your own" back={back()} />
      <form
        className="mt-6"
        onSubmit={(event) => {
          event.preventDefault();
          go();
        }}
      >
        <Form>
          <FormField name="Address">
            <Field autoFocus type="text" inputMode="url" placeholder="Web address of the connector" value={typed} readOnly={locked} onChange={(event) => setTyped(event.target.value)} />
          </FormField>
          <FormField name="Name">
            <Field placeholder={fallback || "Optional"} maxLength={80} value={name} readOnly={locked} onChange={(event) => setName(event.target.value)} />
          </FormField>
          <Where value={workspaces} locked={locked} onChange={setWorkspaces} />
        </Form>
        {!locked && (
          <div className="flex justify-end pt-4">
            <Button type="submit" look="main" disabled={!url || workspaces?.length === 0}>
              Connect
            </Button>
          </div>
        )}
      </form>
      {flow && (
        <div className={locked ? "pt-5" : "pt-1"}>
          <FlowState flowKey={key} name={name.trim() || fallback} again={false} />
        </div>
      )}
    </Page>
  );
}

function Where({ value, locked, onChange }: { value: string[] | null; locked: boolean; onChange: (value: string[] | null) => void }) {
  const workspaces = useWorkspaceRows();
  if (workspaces.length < 2) return null;
  const said = placesSaid(value, workspaces);
  const known = workspaces.filter(({ id }) => value?.includes(id));
  return (
    <FormButtons name="Workspaces">
      <Popover.Root>
        <Popover.Trigger disabled={locked} aria-label={`Workspaces: ${said}`} className={`${FIELD} w-full [--lead:20px]`}>
          {value === null || known.length === 1 ? <WorkspaceLine workspace={known[0] ?? null} /> : <span className="min-w-0 flex-1 truncate">{said}</span>}
          <Icon name="chevron-down" size={14} className={FIELD_MORE} />
        </Popover.Trigger>
        <PopCard label="Workspaces" className="w-64">
          <WorkspacePicker several all workspaces={workspaces} chosen={value} onPick={(id) => onChange(flipWorkspace(value, id, workspaces))} />
        </PopCard>
      </Popover.Root>
    </FormButtons>
  );
}
