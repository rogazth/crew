import { Menu } from "@base-ui/react/menu";
import { openNewWorkspace } from "../features/workspace/new/open";
import { Icon } from "../kit/Icon";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { endPeek } from "../state/frame";
import { newBot } from "../state/newBots";
import { newSession } from "../state/newSessions";
import { useWorkspaces } from "../state/workspaces";

function open(make: (workspaceId: string) => void) {
  const { activeId } = useWorkspaces.getState();
  if (activeId) make(activeId);
  endPeek();
}

/** What can be made new from anywhere: a routine or a service is made in its own page. */
export function AddMenu() {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label="New"
        title="New"
        className="grid size-[30px] flex-none place-items-center rounded-r2 bg-card text-quiet shadow-lift transition-colors duration-120 hover:text-t1 data-popup-open:text-t1"
      >
        <Icon name="plus" />
      </Menu.Trigger>
      <MenuPopup align="end">
        <MenuItem icon="new-session" onClick={() => open(newSession)}>
          New session
        </MenuItem>
        <MenuItem icon="bot" onClick={() => open(newBot)}>
          New bot
        </MenuItem>
        <MenuLine />
        <MenuItem icon="workspace" onClick={openNewWorkspace}>
          New workspace
        </MenuItem>
      </MenuPopup>
    </Menu.Root>
  );
}
