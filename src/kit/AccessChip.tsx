import { Menu } from "@base-ui/react/menu";
import { ACCESS, accessOf } from "../lib/access";
import type { Autonomy } from "../lib/types";
import { Chip } from "./Chip";
import { Icon } from "./Icon";
import { MenuPick, MenuPopup } from "./Menu";

type AccessChipProps = { value: Autonomy; disabled?: boolean; open: boolean; onOpen: (open: boolean) => void; onChange: (value: Autonomy) => void };

/** What an agent may do without asking. */
export function AccessChip({ value, disabled = false, open, onOpen, onChange }: AccessChipProps) {
  const now = accessOf(value);
  return (
    <Menu.Root modal={false} open={open} onOpenChange={onOpen}>
      <Menu.Trigger disabled={disabled} render={<Chip className="flex-none" aria-label={`Permissions: ${now.name}`} title={now.means} picture={<Icon name={now.icon} size={15} />} />}>
        <span className="truncate @max-[340px]:hidden">{now.name}</span>
      </Menu.Trigger>
      <MenuPopup>
        {ACCESS.map(({ id, name, icon, means }) => (
          <MenuPick key={id} on={id === now.id} picture={<Icon name={icon} size={15} />} title={means} onClick={() => onChange(id)}>
            {name}
          </MenuPick>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
