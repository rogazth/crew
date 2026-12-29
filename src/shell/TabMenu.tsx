import type { ReactNode } from "react";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { canReopen, closes, closeTab, moveTab, reopenTab, stripOf, useTabs, type Closing, type TabSide } from "../state/tabs";

type TabMenuProps = {
  workspaceId: string;
  side: TabSide;
  on: string;
};

/** What a right click on a tab opens: what is done to the tab, and nothing of what it holds. It moves it without dragging it, too. */
export function TabMenu({ workspaceId, side, on }: TabMenuProps) {
  const strip = useTabs((state) => stripOf(state, workspaceId, side));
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

function Item({ off = false, onClick, children }: { off?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <MenuItem disabled={off} onClick={onClick}>
      {children}
    </MenuItem>
  );
}
