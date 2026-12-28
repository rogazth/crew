import { Menu } from "@base-ui/react/menu";
import { openNewWorkspace } from "../features/workspace/new/open";
import { Icon } from "../kit/Icon";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { Thing } from "../kit/Thing";
import { useMedia } from "../kit/useMedia";
import { matches, PHONE } from "../lib/media";
import { endPeek } from "../state/frame";
import { useCanMakeWorkspace } from "../state/machineCan";
import { newBot } from "../state/newBots";
import { newSession } from "../state/newSessions";
import { useWorkspaces } from "../state/workspaces";

function open(make: (workspaceId: string) => void) {
  const { activeId } = useWorkspaces.getState();
  if (activeId) make(activeId);
  // A phone goes from its list to what opens: a dialog is over the list.
  if (!matches(PHONE)) endPeek();
}

/** What is made new most: a routine or a service is asked for from its own list. */
export function AddMenu() {
  const makes = useCanMakeWorkspace();
  const phone = useMedia(PHONE);
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label="New"
        data-tip="New"
        className="grid size-[30px] flex-none place-items-center rounded-r2 bg-card text-quiet shadow-lift transition-colors duration-120 hover:text-t1 data-popup-open:text-t1"
      >
        <Icon name="plus" />
      </Menu.Trigger>
      <MenuPopup align="end">
        <MenuItem picture={<Thing name="chats" size={16} />} onClick={() => open(newSession)}>
          {phone ? "New session" : "New tab"}
        </MenuItem>
        <MenuItem picture={<Thing name="bot" size={16} />} onClick={() => open(newBot)}>
          New bot
        </MenuItem>
        {makes && (
          <>
            <MenuLine />
            <MenuItem picture={<Thing name="workspace" size={16} />} onClick={openNewWorkspace}>
              New workspace
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
