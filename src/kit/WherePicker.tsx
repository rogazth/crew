import { Menu } from "@base-ui/react/menu";
import { useState, type ReactNode } from "react";
import { Chip } from "./Chip";
import { Glide } from "./Glide";
import { Icon, type IconName } from "./Icon";
import { MenuItem, MenuLine, MenuPick, MenuPopup } from "./Menu";
import { LIST } from "./popup";

export type Where = {
  id: string;
  icon: IconName;
  /** Drawn, in the place of its icon. */
  art?: ReactNode;
  name: string;
  /** Why it can't be picked. */
  off?: string | null;
};

type WherePickerProps = {
  label: string;
  /** The id of the one it is in. */
  now: string;
  all: readonly Where[];
  onPick: (id: string) => void;
  /** It says that it opens: where nothing around it does. */
  chevron?: boolean;
  /** What else is done with them, at the end: each is asked for in the same card. `pick` goes to one, `close` stays where it is. */
  more?: readonly { icon: IconName; name: string; bad?: boolean; ask: (pick: (id: string) => void, close: () => void) => ReactNode }[];
};

/** Where something new will be: a chip that opens the other places it could. */
export function WherePicker({ label, now, all, onPick, chevron = false, more = [] }: WherePickerProps) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const asked = more.find(({ name }) => name === asking);
  const here = all.find(({ id }) => id === now);

  const turn = (next: boolean) => {
    if (next) setAsking(null);
    setOpen(next);
  };
  const pick = (id: string) => {
    setOpen(false);
    onPick(id);
  };

  return (
    <Menu.Root modal={false} open={open} onOpenChange={turn}>
      <Menu.Trigger render={<Chip className="flex-initial" aria-label={`${label}: ${here?.name ?? ""}`} title={here?.name} picture={here && (here.art ?? <Icon name={here.icon} size={15} />)} />}>
        <span className="truncate">{here?.name}</span>
        {chevron && <Icon name="chevron-down" size={14} className="flex-none text-t3" />}
      </Menu.Trigger>
      <MenuPopup page={asked && { name: asked.name, onBack: () => setAsking(null) }}>
        {asked ? (
          asked.ask(pick, () => setOpen(false))
        ) : (
          <>
            <div className={LIST}>
              <Glide />
              {all.map(({ id, icon, art, name, off }) => (
                <MenuPick key={id} on={id === now} picture={art ?? <Icon name={icon} size={15} />} title={name} off={off} onClick={() => pick(id)}>
                  {name}
                </MenuPick>
              ))}
            </div>
            {more.length > 0 && <MenuLine />}
            {more.map(({ icon, name, bad = false }) => (
              <MenuItem key={name} icon={icon} bad={bad} closeOnClick={false} onClick={() => setAsking(name)}>
                {name}
              </MenuItem>
            ))}
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
