import type { ReactNode } from "react";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { findIn } from "../state/chatFind";
import { useFresh } from "../state/fresh";
import { openProfile } from "../state/profiles";
import { useSessions } from "../state/sessions";
import { canReopen, closes, closeTab, moveTab, reopenTab, stripOf, useTabs, type Closing, type TabSide } from "../state/tabs";

/** What a right click on a tab opens. It moves a tab without dragging it, too. */
export function TabMenu({ workspaceId, side, on }: { workspaceId: string; side: TabSide; on: string }) {
  const strip = useTabs((state) => stripOf(state, workspaceId, side));
  const tab = strip.tabs.find(({ key }) => key === on);
  const reopens = useTabs((state) => canReopen(state, workspaceId));
  const blank = on === "new";
  const other = side === "middle" ? "right" : "middle";
  const close = (closing: Closing, name: string) => (
    // A new tab alone in the middle would only leave another. On the right it closes that side.
    <Item off={!strip.tabs.some(closes(strip, on, closing)) || (side === "middle" && blank && strip.tabs.length === 1)} onClick={() => closeTab(workspaceId, side, on, closing)}>
      {name}
    </Item>
  );
  return (
    <MenuPopup>
      {tab?.kind === "session" && <OfBot workspaceId={workspaceId} sessionId={tab.sessionId} />}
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

/** What there is of a bot, from its chat. */
function OfBot({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  return bot && <Item onClick={() => openProfile(workspaceId, sessionId)}>Profile</Item>;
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
    <MenuItem disabled={off} onClick={onClick}>
      {children}
    </MenuItem>
  );
}
