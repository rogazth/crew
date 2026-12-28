import { Icon } from "../../kit/Icon";
import { MenuPick } from "../../kit/Menu";
import { ACCESS, accessOf } from "../../lib/access";
import type { Autonomy } from "../../lib/types";
import { Choose } from "./Choose";

/** What a bot may do without asking. */
export function PermissionsField({ value, disabled, onChange }: { value: Autonomy; disabled: boolean; onChange: (value: Autonomy) => void }) {
  const access = accessOf(value);
  return (
    <Choose label="Permissions" now={access.name} title={access.means} picture={<Icon name={access.icon} size={15} />} disabled={disabled}>
      {ACCESS.map(({ id, name, icon, means }) => (
        <MenuPick key={id} on={id === access.id} picture={<Icon name={icon} size={15} />} title={means} onClick={() => onChange(id)}>
          {name}
        </MenuPick>
      ))}
    </Choose>
  );
}
