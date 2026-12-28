import { Menu } from "@base-ui/react/menu";
import { useRef } from "react";
import { IconButton } from "../../../kit/IconButton";
import { MenuItem, MenuPopup } from "../../../kit/Menu";
import { addsIn, type Added } from "./adds";

/** What + opens on a phone, where the field does not keep the keys for it. */
export function AddMenu({ sessionId, onAdd }: { sessionId: string; onAdd: (what: Added) => void }) {
  /** What was chosen goes on in the field, or in another place. */
  const chose = useRef(false);
  return (
    <Menu.Root onOpenChange={(open) => open && (chose.current = false)}>
      <Menu.Trigger render={<IconButton icon="plus" label="Add" className="write-add" />} />
      <MenuPopup label="Add" side="top" finalFocus={() => !chose.current}>
        {addsIn(sessionId).map(({ what, name, icon }) => (
          <MenuItem
            key={what}
            icon={icon}
            onClick={() => {
              chose.current = true;
              onAdd(what);
            }}
          >
            {name}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
