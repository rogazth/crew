import { Menu } from "@base-ui/react/menu";
import { openNewWorkspace } from "../features/workspace/new/open";
import { Glide } from "../kit/Glide";
import { Icon } from "../kit/Icon";
import { Lead, MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { ITEM, LIST } from "../kit/popup";
import { reorder, step } from "../kit/reorder";
import { RowGrip } from "../kit/RowGrip";
import { Signal } from "../kit/Signal";
import type { Workspace } from "../lib/types";
import { useCanMakeWorkspace } from "../state/machineCan";
import { watchEveryChat } from "../state/paletteReach";
import { useSessions, workspaceLight } from "../state/sessions";
import { useWorkspacePlaces } from "../state/workspacePlaces";
import { activateWorkspace, activeWorkspace, moveWorkspace, useWorkspaces } from "../state/workspaces";
import { WorkspaceTile } from "./WorkspaceTile";

/** The workspace on screen, as wide as its name; it opens the others, with what goes on in each. */
export function WorkspaceMenu() {
  const active = useWorkspaces(activeWorkspace);
  const makes = useCanMakeWorkspace();
  if (!active) return <span className="h-[30px]" />;
  return (
    <Menu.Root modal={false} onOpenChange={(open) => open && watchEveryChat()}>
      <Menu.Trigger className="group flex h-[30px] min-w-0 items-center gap-1.5 rounded-r2 px-1.5 text-head font-medium text-t1 transition-colors duration-120 hover:bg-hover data-popup-open:bg-hover">
        <WorkspaceTile workspace={active} size={18} />
        <span className="min-w-0 truncate">{active.name}</span>
        <Icon name="chevron-down" size={13} className="text-faint group-hover:text-t2 group-data-popup-open:text-t2" />
      </Menu.Trigger>
      {/* No wider than the sidebar it hangs from: past that a name is cut, for one long one leaves all the others with a blank beside them. */}
      <MenuPopup label="Workspaces" className="max-w-60! [--lead:20px]">
        <Workspaces activeId={active.id} />
        {makes && (
          <>
            <MenuLine />
            <MenuItem icon="plus" onClick={openNewWorkspace}>
              New workspace
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

function Workspaces({ activeId }: { activeId: string }) {
  const list = useWorkspaces((state) => state.list);
  const places = useWorkspacePlaces();
  // Home stays first, and the rest are counted from after it.
  const homes = list.filter((workspace) => workspace.home).length;
  return (
    <Menu.RadioGroup value={activeId} onValueChange={activateWorkspace} data-fade className={LIST}>
      <Glide />
      {list.map((workspace, at) => (
        <Item key={workspace.id} workspace={workspace} place={places[workspace.id]} active={workspace.id === activeId} at={at} homes={homes} />
      ))}
    </Menu.RadioGroup>
  );
}

const STEP: Record<string, 1 | -1> = { ArrowUp: -1, ArrowDown: 1 };

type ItemProps = {
  workspace: Workspace;
  /** Where it is, when another has its name. */
  place: string | undefined;
  active: boolean;
  at: number;
  homes: number;
};

/** One of them: dragged to its place, or taken there with Alt and the arrows. */
function Item({ workspace, place, active, at, homes }: ItemProps) {
  const { id, name, home } = workspace;
  const move = (event: Parameters<NonNullable<Menu.RadioItem.Props["onKeyDown"]>>[0]) => {
    const by = STEP[event.key];
    if (!by || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    // An arrow alone goes to the next row.
    event.stopPropagation();
    event.preventBaseUIHandler();
    if (!home) step(event.currentTarget, () => void moveWorkspace(at, at + by));
  };
  return (
    <Menu.RadioItem
      value={id}
      label={name}
      closeOnClick
      onKeyDown={move}
      data-sortable={home ? undefined : ""}
      onPointerDown={home ? undefined : (event) => reorder(event, (from, to) => void moveWorkspace(from + homes, to + homes))}
      className={ITEM}
    >
      {!home && <RowGrip />}
      <Lead>
        <WorkspaceTile workspace={workspace} size={20} />
      </Lead>
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="truncate">{name}</span>
        {place && <span className="max-w-24 flex-none truncate text-label text-t3">{place}</span>}
      </span>
      <span className="grid w-3.5 flex-none place-items-center">{active ? <Icon name="check" size={14} /> : <GoesOn id={id} />}</span>
    </Menu.RadioItem>
  );
}

/** Someone there waits for the person, stopped, or is at work. What was only not read yet is no reason to go. */
function GoesOn({ id }: { id: string }) {
  const light = useSessions((state) => workspaceLight(state, id));
  return light && light !== "unread" ? <Signal light={light} /> : null;
}
