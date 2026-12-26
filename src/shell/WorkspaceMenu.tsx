import { Menu } from "@base-ui/react/menu";
import { openNewWorkspace } from "../features/workspace/new/open";
import { Glide } from "../kit/Glide";
import { Icon } from "../kit/Icon";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { ITEM, LIST } from "../kit/popup";
import { reorder } from "../kit/reorder";
import { activateWorkspace, activeWorkspace, moveWorkspace, useWorkspaces } from "../state/workspaces";
import { WorkspaceTile } from "./WorkspaceTile";

/** The workspace on screen, as wide as its name; it opens the others, which are put in order by dragging them. */
export function WorkspaceMenu() {
  const active = useWorkspaces(activeWorkspace);
  const list = useWorkspaces((state) => state.list);
  const homes = list.filter((workspace) => workspace.home).length;
  if (!active) return <span className="h-[30px]" />;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="group flex h-[30px] min-w-0 items-center gap-1.5 rounded-r2 px-1.5 text-head font-medium text-t1 transition-colors duration-120 hover:bg-hover data-popup-open:bg-hover">
        <WorkspaceTile workspace={active} size={18} />
        <span className="min-w-0 truncate">{active.name}</span>
        <Icon name="chevron-down" size={13} className="text-faint group-hover:text-t2 group-data-popup-open:text-t2" />
      </Menu.Trigger>
      <MenuPopup className="min-w-(--anchor-width) [--lead:24px]">
        <Menu.RadioGroup value={active.id} onValueChange={activateWorkspace} data-fade className={LIST}>
          <Glide />
          {list.map((workspace) => (
            <Menu.RadioItem
              key={workspace.id}
              value={workspace.id}
              closeOnClick
              // Home stays first.
              data-sortable={workspace.home ? undefined : ""}
              onPointerDown={workspace.home ? undefined : (event) => reorder(event, (from, to) => void moveWorkspace(from + homes, to + homes))}
              className={`${ITEM} group`}
            >
              <WorkspaceTile workspace={workspace} size={24} />
              <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
              <span className="ml-2 w-3.5 flex-none text-t2">
                <Menu.RadioItemIndicator>
                  <Icon name="check" size={14} />
                </Menu.RadioItemIndicator>
              </span>
              <span className="w-3.5 flex-none text-faint group-hover:text-t2">{!workspace.home && <Icon name="grip" size={14} />}</span>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
        <MenuLine />
        <MenuItem icon="plus" onClick={openNewWorkspace}>
          New workspace
        </MenuItem>
      </MenuPopup>
    </Menu.Root>
  );
}
