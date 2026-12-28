import { Menu } from "@base-ui/react/menu";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { ButtonGroup, GroupButton } from "../../../kit/ButtonGroup";
import { Icon } from "../../../kit/Icon";
import { lettersFor } from "../../../kit/initials";
import { MenuItem, MenuPopup } from "../../../kit/Menu";
import { More } from "../../../kit/More";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { Tile } from "../../../kit/Tile";
import { reconnect, remotesLoaded } from "../../../lib/client/registry";
import { askCentral, useCentral, useCentralFree, useIsCentral } from "../../../state/centralMove";
import { useKeeps, useMachinesSeen, useSaidHere, useWorkspacesOn, type MachineNow } from "../../../state/machineList";
import { removeMachine, useMachineWork } from "../../../state/machineWork";
import { goInSettings, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { Facts } from "../connectors/Facts";
import { CentralNote } from "./CentralNote";
import { EditMachine } from "./EditMachine";
import { MachineTile } from "./MachineTile";
import { MachineUse } from "./MachineUse";
import { MakeCentral } from "./MakeCentral";
import { ProvidersOn } from "./ProvidersOn";
import { useRestart } from "./Restart";
import { RunsOn } from "./RunsOn";
import { UpdateButton } from "./UpdateButton";
import { useLine } from "./words";

/** The page of a machine: how it is, what is on it, and what is done to it. */
export function MachinePage({ id }: { id: string }) {
  const machine = useMachinesSeen().find((one) => one.id === id);
  // A window that is loaded again on it does not know them all yet.
  const [known, setKnown] = useState(false);
  useEffect(() => {
    let left = false;
    void remotesLoaded().then(() => !left && setKnown(true));
    return () => void (left = true);
  }, []);
  const gone = known && !machine;
  // Taken out from here, or from somewhere else.
  useEffect(() => {
    if (gone) goInSettings(null);
  }, [gone]);
  return machine ? <Shown machine={machine} /> : null;
}

function Shown({ machine }: { machine: MachineNow }) {
  const here = useSaidHere();
  const { line, bad, busy, waits } = useLine(machine, here);
  const { id, name, local, standing, how, newer, where, os, version } = machine;
  const keeps = useKeeps(id);
  const central = useIsCentral(id);
  // A workspace is only on machines: its list has no other device.
  const list = useSettings((state) => (state.of === "workspace" ? "Machines" : "Devices"));
  const [open, setOpen] = useState(false);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const restart = useRestart(machine, actions);
  const free = useCentralFree();
  const several = useMachinesSeen().length > 1;
  const known = useCentral() !== null;
  // One that is off could not take it, and there is one move at a time.
  const makes = known && several && free && !central && standing === "on";
  const facts = [
    ["Status", busy || waits ? line : local && here ? "This computer" : how],
    ...(where ? ([["Address", where]] as const) : []),
    ...(version ? ([["Version", newer && newer !== version ? `${version}, and ${newer} is ready` : version]] as const) : []),
    ...(os ? ([["System", os]] as const) : []),
  ] as const;
  return (
    <Page label={name} lands>
      <PageHead title={name} lead={<MachineTile local={local} off={standing === "off" && !busy} />} back={{ name: list, go: () => goInSettings(null) }}>
        {(busy || standing === "connecting") && <Spinner />}
        {!busy && newer && <UpdateButton machine={machine} waits={waits} small={false} />}
        {!busy && standing === "off" && <Button onClick={() => reconnect(id)}>Try again</Button>}
        {(!local || makes) && (
          <div ref={setActions} className="flex">
            <ButtonGroup>
              <Actions machine={machine} keeps={keeps || central || local} disabled={busy}>
                {!local && (
                  <MenuItem icon="edit" onClick={() => setOpen(true)}>
                    Edit
                  </MenuItem>
                )}
                {makes && (
                  <MenuItem icon="server" onClick={() => askCentral(id)}>
                    Make main computer
                  </MenuItem>
                )}
                {!local && restart.item}
              </Actions>
            </ButtonGroup>
          </div>
        )}
        {restart.asking}
      </PageHead>
      {bad && (
        <p role="alert" className="mt-3 text-label wrap-anywhere text-bad select-text">
          {line}
        </p>
      )}
      <CentralNote machine={machine} />
      {standing === "on" && (
        <>
          <MachineUse envId={id} />
          <RunsOn envId={id} />
          <ProvidersOn envId={id} />
        </>
      )}
      <OnIt id={id} />
      <Facts facts={bad ? facts.slice(1) : facts} />
      {!local && <EditMachine open={open} machine={machine} onDone={() => setOpen(false)} />}
      <MakeCentral />
    </Page>
  );
}

/** What is done to it now and then. One that keeps what is everyone's can't be taken out. */
function Actions({ machine: { id, name }, keeps, disabled, children }: { machine: MachineNow; keeps: boolean; disabled: boolean; children: ReactNode }) {
  const problem = useMachineWork((state) => state.problems[id]);
  if (keeps)
    return (
      <Menu.Root modal={false}>
        <Menu.Trigger disabled={disabled} render={<GroupButton icon="more" label={`More for ${name}`} data-tip="More" />} />
        <MenuPopup align="end">{children}</MenuPopup>
      </Menu.Root>
    );
  return (
    <More of={name} verb="Remove" fact="What its agents are doing there stops. Its chats and files stay." problem={problem} disabled={disabled} onRemove={() => removeMachine(id)}>
      {children}
    </More>
  );
}

/** The workspaces that are on it. Home is on every one. */
function OnIt({ id }: { id: string }) {
  const on = useWorkspacesOn(id);
  const icons = useWorkspaces((state) => state.icons);
  if (on.length === 0) return null;
  return (
    <PagePart name="Workspaces">
      <div role="list" aria-label="Workspaces" className="flex flex-wrap gap-2">
        {on.map((workspace) => (
          <span key={workspace.id} role="listitem" className="flex h-8 max-w-full min-w-0 items-center gap-2 rounded-r2 bg-box pr-3 pl-1.5 text-label font-medium text-t1">
            <Tile size={20} image={icons[workspace.id]?.image} fill={icons[workspace.id]?.choice === "upload"}>
              {workspace.home ? <Icon name="home" size={12} /> : lettersFor(workspace.name, 20)}
            </Tile>
            <span className="truncate">{workspace.name}</span>
          </span>
        ))}
      </div>
    </PagePart>
  );
}
