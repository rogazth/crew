import { Menu } from "@base-ui/react/menu";
import { useState, type ReactNode } from "react";
import { Chip } from "./Chip";
import { Glide } from "./Glide";
import { Icon, type IconName } from "./Icon";
import { MenuLine, MenuPopup } from "./Menu";
import { ITEM, LIST } from "./popup";

export type Where = {
  id: string;
  icon: IconName;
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
  /** One more, at the end, that is not there yet: it is asked for in the same card. `pick` goes to it. */
  another?: { icon: IconName; name: string; ask: (pick: (id: string) => void) => ReactNode };
};

/** Where something new will be: a chip that opens the other places it could. */
export function WherePicker({ label, now, all, onPick, chevron = false, another }: WherePickerProps) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const here = all.find(({ id }) => id === now);

  const turn = (next: boolean) => {
    if (next) setAsking(false);
    setOpen(next);
  };
  const pick = (id: string) => {
    setOpen(false);
    onPick(id);
  };
  const row = ({ icon, name }: Pick<Where, "icon" | "name">) => (
    <>
      <span className="grid w-5 flex-none place-items-center text-t3">
        <Icon name={icon} size={15} />
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
    </>
  );

  return (
    <Menu.Root modal={false} open={open} onOpenChange={turn}>
      <Menu.Trigger render={<Chip className="flex-initial" aria-label={`${label}: ${here?.name ?? ""}`} title={here?.name} picture={here && <Icon name={here.icon} size={14} />} />}>
        <span className="truncate">{here?.name}</span>
        {chevron && <Icon name="chevron-down" size={14} className="flex-none text-t3" />}
      </Menu.Trigger>
      <MenuPopup className="min-w-44">
        {asking && another ? (
          another.ask(pick)
        ) : (
          <>
            <div className={LIST}>
              <Glide />
              {all.map((one) => (
                <Menu.Item key={one.id} role="menuitemradio" aria-checked={one.id === now} disabled={Boolean(one.off)} title={one.name} className={ITEM} onClick={() => pick(one.id)}>
                  {row(one)}
                  {one.off ? <span className="flex-none pl-3 text-label text-t3">{one.off}</span> : <span className="w-4 flex-none pl-1">{one.id === now && <Icon name="check" size={15} />}</span>}
                </Menu.Item>
              ))}
            </div>
            {another && (
              <>
                <MenuLine />
                <Menu.Item closeOnClick={false} className={ITEM} onClick={() => setAsking(true)}>
                  {row(another)}
                </Menu.Item>
              </>
            )}
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
