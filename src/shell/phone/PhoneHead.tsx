import { Menu } from "@base-ui/react/menu";
import { Icon } from "../../kit/Icon";
import { MenuItem, MenuPopup } from "../../kit/Menu";
import { findIn } from "../../state/chatFind";
import { useFresh } from "../../state/fresh";
import { newSession } from "../../state/newSessions";
import { openProfile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { activeTab, stripOf, useTabs } from "../../state/tabs";
import { TabLead } from "../TabLead";
import { newName, useTabNames } from "../tabNames";

/** The row over what is open on a phone: the way back has its place in it (PhoneBack), and a page's title is under it. Only a chat has its name here. */
export function PhoneHead({ workspaceId }: { workspaceId: string }) {
  const tab = useTabs((state) => activeTab(stripOf(state, workspaceId, "middle")));
  const [name] = useTabNames([tab]);
  return (
    <header className="win-strip phone-head">
      {tab.kind === "new" && <span className="phone-title">{newName()}</span>}
      {tab.kind === "session" && (
        <>
          <Menu.Root modal={false}>
            <Menu.Trigger className="phone-title">
              <span className="grid w-5 flex-none place-items-center text-quiet">
                <TabLead tab={tab} />
              </span>
              <span className="min-w-0 truncate">{name}</span>
              <Icon name="chevron-down" size={14} className="flex-none text-faint" />
            </Menu.Trigger>
            <MenuPopup align="start" label={name!}>
              <OfChat workspaceId={workspaceId} sessionId={tab.sessionId} />
            </MenuPopup>
          </Menu.Root>
          <button type="button" aria-label="New session" className="phone-new" onClick={() => newSession(workspaceId)}>
            <Icon name="plus" size={20} />
          </button>
        </>
      )}
    </header>
  );
}

function OfChat({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const fresh = useFresh(sessionId);
  return (
    <>
      {bot && (
        <MenuItem icon="profile" onClick={() => openProfile(workspaceId, sessionId)}>
          Profile
        </MenuItem>
      )}
      <MenuItem icon="search" disabled={fresh} onClick={() => findIn(workspaceId, sessionId)}>
        Find in chat
      </MenuItem>
    </>
  );
}
