import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { Field } from "../../../kit/Field";
import { Form, FormField } from "../../../kit/Form";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Popover } from "@base-ui/react/popover";
import { PopCard } from "../../../kit/PopCard";
import { accountsIn, addressIn, keyOfConnector, keyOfSource, nameOfAddress } from "../../../lib/connectorEntries";
import { connect, leave, useFlows } from "../../../state/connecting";
import { useConnectorList } from "../../../state/connectorList";
import { goInSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { placesAtFirst } from "./errand";
import { FlowState } from "./FlowState";
import { back } from "./inside";
import { WorkspacePicks } from "./WorkspacePicks";
import { placesSaid } from "./words";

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
  const list = useWorkspaces((state) => state.list);
  if (list.length < 2) return null;
  return (
    <div className="grid justify-items-start gap-2">
      <span className="leading-5 font-medium text-t1">Workspaces</span>
      <Popover.Root>
        <Popover.Trigger render={<Button disabled={locked} />}>
          {placesSaid(value, list)}
          <Icon name="chevron-down" size={14} className="text-t3" />
        </Popover.Trigger>
        <PopCard label="Workspaces" className="w-64">
          <WorkspacePicks value={value} onChange={onChange} />
        </PopCard>
      </Popover.Root>
    </div>
  );
}
