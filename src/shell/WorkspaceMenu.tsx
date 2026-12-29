import { Menu } from "@base-ui/react/menu";
import { openNewWorkspace } from "../features/workspace/new/open";
import { Glide } from "../kit/Glide";
import { Icon } from "../kit/Icon";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { ITEM, LIST } from "../kit/popup";
import { reorder, step } from "../kit/reorder";
import { RowGrip } from "../kit/RowGrip";
import { Signal } from "../kit/Signal";
import { WorkspaceLine } from "../kit/WorkspaceLine";
import { useMedia } from "../kit/useMedia";
import { WorkspaceTile } from "../kit/WorkspaceTile";
import { PHONE } from "../lib/media";
import type { WorkspaceRow } from "../lib/workspaceRows";
import { useCanMakeWorkspace } from "../state/machineCan";
import { watchEveryChat } from "../state/paletteReach";
import { useSessions, workspaceLight } from "../state/sessions";
import { useWorkspaceLook, useWorkspaceRows } from "../state/workspaceRows";
import { activateWorkspace, moveWorkspace, useWorkspaces } from "../state/workspaces";

/** The workspace on screen, as wide as its name; it opens the others, with what goes on in each. */
export function WorkspaceMenu() {
  const active = useWorkspaceLook(useWorkspaces((state) => state.activeId) ?? "");
  const makes = useCanMakeWorkspace();
  const size = useMedia(PHONE) ? 32 : 18;
  const only = useWorkspaceRows().length < 2 && !makes;
  if (!active) return <span className="h-[30px]" />;
  // Where the person already is, and nowhere to go: its name alone.
  if (only)
    return (
      <span className="flex h-[30px] min-w-0 items-center gap-1.5 px-1.5 text-head font-medium text-t1">
        <WorkspaceTile workspace={active} size={size} />
        <span className="min-w-0 truncate">{active.name}</span>
      </span>
    );
  return (
    <Menu.Root modal={false} onOpenChange={(open) => open && watchEveryChat()}>
      <Menu.Trigger className="group flex h-[30px] min-w-0 items-center gap-1.5 rounded-r2 px-1.5 text-head font-medium text-t1 transition-colors duration-120 hover:bg-hover data-popup-open:bg-hover">
        <WorkspaceTile workspace={active} size={size} />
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
  const list = useWorkspaceRows();
  // Home stays first, and the rest are counted from after it.
  const homes = list.filter((workspace) => workspace.home).length;
  return (
    <Menu.RadioGroup value={activeId} onValueChange={activateWorkspace} data-fade className={LIST}>
      <Glide />
      {list.map((workspace, at) => (
        <Item key={workspace.id} workspace={workspace} active={workspace.id === activeId} at={at} homes={homes} />
      ))}
    </Menu.RadioGroup>
  );
}

const STEP: Record<string, 1 | -1> = { ArrowUp: -1, ArrowDown: 1 };

type ItemProps = {
  workspace: WorkspaceRow;
  active: boolean;
  at: number;
  homes: number;
};

/** One of them: dragged to its place, or taken there with Alt and the arrows. */
function Item({ workspace, active, at, homes }: ItemProps) {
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
      data-fill="one"
      className={ITEM}
    >
      {!home && <RowGrip />}
      <WorkspaceLine workspace={workspace} />
      {!active && <GoesOn id={id} />}
    </Menu.RadioItem>
  );
}

/** Someone there waits for the person, stopped, or is at work. What was only not read yet is no reason to go. */
function GoesOn({ id }: { id: string }) {
  const light = useSessions((state) => workspaceLight(state, id));
  return light && light !== "unread" ? <Signal light={light} /> : null;
}
