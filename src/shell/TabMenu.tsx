import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { MenuLine, MenuPopup } from "../kit/Menu";
import { ITEM } from "../kit/popup";
import { findIn } from "../state/chatFind";
import { useFresh } from "../state/fresh";
import { openProfile, talkTo } from "../state/profiles";
import { useSessions } from "../state/sessions";
import { canReopen, closes, closeTab, moveTab, reopenTab, stripOf, useTabs, type Closing, type Tab, type TabSide } from "../state/tabs";

/** What a right click on a tab opens. It moves a tab without dragging it, too. */
export function TabMenu({ workspaceId, side, on }: { workspaceId: string; side: TabSide; on: string }) {
  const strip = useTabs((state) => stripOf(state, workspaceId, side));
  const tab = strip.tabs.find(({ key }) => key === on);
  const reopens = useTabs((state) => canReopen(state, workspaceId));
  const blank = on === "new";
  const other = side === "middle" ? "right" : "middle";
  const close = (closing: Closing, name: string) => (
    // A new tab alone would only leave another.
    <Item off={!strip.tabs.some(closes(strip, on, closing)) || (blank && strip.tabs.length === 1)} onClick={() => closeTab(workspaceId, side, on, closing)}>
      {name}
    </Item>
  );
  return (
    <MenuPopup>
      <OfBot workspaceId={workspaceId} tab={tab} />
      {tab?.kind === "session" && <OfChat workspaceId={workspaceId} sessionId={tab.sessionId} />}
      {close("it", "Close")}
      {close("others", "Close others")}
      {close("after", "Close to the right")}
      <MenuLine />
      <Item off={!reopens} onClick={() => reopenTab(workspaceId)}>
        Reopen closed tab
      </Item>
      <MenuLine />
      <Item off={blank} onClick={() => moveTab(workspaceId, on, other)}>
        {other === "right" ? "Move to the right side" : "Move to the middle"}
      </Item>
    </MenuPopup>
  );
}

/** From a bot's chat, to who it is; and from there, to its chat. */
function OfBot({ workspaceId, tab }: { workspaceId: string; tab: Tab | undefined }) {
  const id = tab?.kind === "session" || tab?.kind === "profile" ? tab.sessionId : "";
  const bot = useSessions((state) => state.rows[id]?.kind === "bot");
  if (!bot) return null;
  return (
    <>
      {tab?.kind === "session" ? (
        <Item onClick={() => openProfile(workspaceId, id)}>Profile</Item>
      ) : (
        <Item onClick={() => talkTo(workspaceId, id)}>Message</Item>
      )}
      {tab?.kind === "profile" && <MenuLine />}
    </>
  );
}

function OfChat({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  const fresh = useFresh(sessionId);
  return (
    <>
      <Item off={fresh} onClick={() => findIn(workspaceId, sessionId)}>
        Find in chat
      </Item>
      <MenuLine />
    </>
  );
}

function Item({ off = false, onClick, children }: { off?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Menu.Item disabled={off} onClick={onClick} className={ITEM}>
      {children}
    </Menu.Item>
  );
}
