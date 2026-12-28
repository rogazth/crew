import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { MenuItem, MenuLine, MenuPopup } from "../../kit/Menu";
import { ITEM } from "../../kit/popup";
import { useTerminals } from "../../state/terminals";
import { toggleAloud, type TerminalView } from "./view";

/** What a right click on a terminal opens. */
export function TerminalMenu({ view }: { view: TerminalView }) {
  const aloud = useTerminals((state) => state.aloud);
  return (
    <MenuPopup>
      <Item off={!view.term.hasSelection()} onClick={() => view.act("copy")}>
        Copy
      </Item>
      <Item onClick={() => view.act("paste")}>Paste</Item>
      <Item onClick={() => view.act("all")}>Select all</Item>
      <MenuLine />
      <Item onClick={() => view.find()}>Find</Item>
      <Item onClick={() => view.act("clear")}>Clear</Item>
      <MenuLine />
      <Menu.CheckboxItem checked={aloud} onCheckedChange={toggleAloud} className={ITEM}>
        <span className="flex-1">Screen reader support</span>
        <span className="w-3.5 flex-none">
          <Menu.CheckboxItemIndicator>
            <Icon name="check" size={14} />
          </Menu.CheckboxItemIndicator>
        </span>
      </Menu.CheckboxItem>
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
