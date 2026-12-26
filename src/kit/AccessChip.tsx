import { Menu } from "@base-ui/react/menu";
import type { Autonomy } from "../lib/types";
import { Chip } from "./Chip";
import { Icon } from "./Icon";
import { MenuPopup } from "./Menu";
import { ITEM } from "./popup";

const ACCESS = [
  { id: "auto", name: "Auto", icon: "auto", means: "Asks only before what is risky" },
  { id: "full", name: "Full access", icon: "full-access", means: "Never asks" },
] as const satisfies { id: Autonomy; name: string; icon: string; means: string }[];

type AccessChipProps = { value: Autonomy; disabled?: boolean; open: boolean; onOpen: (open: boolean) => void; onChange: (value: Autonomy) => void };

/** What an agent may do without asking. */
export function AccessChip({ value, disabled = false, open, onOpen, onChange }: AccessChipProps) {
  // An older machine may say a level Crew no longer has: that is never more than Auto.
  const now = ACCESS.find(({ id }) => id === value) ?? ACCESS[0];
  return (
    <Menu.Root modal={false} open={open} onOpenChange={onOpen}>
      <Menu.Trigger disabled={disabled} render={<Chip className="flex-none" aria-label={`Permissions: ${now.name}`} title={now.means} picture={<Icon name={now.icon} size={15} />} />}>
        <span className="truncate @max-[340px]:hidden">{now.name}</span>
      </Menu.Trigger>
      <MenuPopup>
        {ACCESS.map(({ id, name, icon, means }) => (
          <Menu.Item key={id} role="menuitemradio" aria-checked={id === now.id} title={means} className={ITEM} onClick={() => onChange(id)}>
            <span className="grid w-5 flex-none place-items-center text-t3">
              <Icon name={icon} size={15} />
            </span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="w-4 flex-none pl-1">{id === now.id && <Icon name="check" size={15} />}</span>
          </Menu.Item>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
