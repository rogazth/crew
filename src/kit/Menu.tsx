import { Menu } from "@base-ui/react/menu";
import { useRef, type ReactNode } from "react";
import { Button } from "./Button";
import { closesBehind } from "./closesBehind";
import { Glide } from "./Glide";
import { Icon, type IconName } from "./Icon";
import { FIND, ITEM, LINE, POPUP } from "./popup";

/** What a menu's button opens, as wide as what it says. */
export function MenuPopup({ align = "start", side = "bottom", stays = false, anchor, label, finalFocus, className, children }: { align?: "start" | "end"; className?: string; children: ReactNode } & MenuPlace) {
  return (
    <Menu.Portal>
      <Menu.Positioner side={side} align={align} sideOffset={6} collisionPadding={8} className="no-drag z-40" {...(anchor && { anchor })}>
        <Menu.Popup {...(!stays && { ref: closesBehind })} {...(label && { "aria-label": label })} {...(finalFocus !== undefined && { finalFocus })} className={`${POPUP} max-w-80 min-w-32 gap-px ${className ?? ""}`}>
          <Glide />
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

type MenuPlace = {
  side?: "top" | "bottom";
  /** What is begun in it ends in another app: it is still there when the person is back. */
  stays?: boolean;
  /** What it opens from, when that is not its own button. */
  anchor?: Menu.Positioner.Props["anchor"];
  label?: string;
  finalFocus?: boolean | (() => boolean);
};

/** What a line of a menu starts with. A line without one keeps its room only while another has one (popup.css); `--lead` is as wide as the widest. */
export const Lead = ({ children }: { children?: ReactNode }) => (
  <span data-lead className="grid w-(--lead,16px) flex-none place-items-center text-quiet transition-colors duration-120 group-data-bad/item:text-bad group-data-highlighted/item:text-t1 group-data-bad/item:group-data-highlighted/item:text-bad">
    {children}
  </span>
);

/** The end of a line that can be chosen: where every menu says which one is. */
export const Check = ({ on }: { on: boolean }) => <span className="w-3.5 flex-none">{on && <Icon name="check" size={14} />}</span>;

const Words = ({ children }: { children: ReactNode }) => <span className="min-w-0 flex-1 truncate">{children}</span>;

type MenuItemProps = {
  icon?: IconName;
  /** It can't be undone: in red, as what it opens. */
  bad?: boolean;
  children: ReactNode;
  disabled?: boolean;
  closeOnClick?: boolean;
  onClick?: () => void;
};

/** Something a menu does. */
export function MenuItem({ icon, bad = false, children, ...rest }: MenuItemProps) {
  return (
    <Menu.Item data-bad={bad || undefined} className={`${ITEM} data-bad:text-bad`} {...rest}>
      <Lead>{icon && <Icon name={icon} size={15} />}</Lead>
      <Words>{children}</Words>
    </Menu.Item>
  );
}

type MenuPickProps = {
  on: boolean;
  picture?: ReactNode;
  title?: string;
  /** Why it can't be picked, in the place of its mark. */
  off?: string | null | undefined;
  children: ReactNode;
  onClick: () => void;
};

/** One of those a menu chooses from. */
export function MenuPick({ on, picture, title, off, children, onClick }: MenuPickProps) {
  return (
    <Menu.Item role="menuitemradio" aria-checked={on} disabled={Boolean(off)} title={title} className={ITEM} onClick={onClick}>
      <Lead>{picture}</Lead>
      <Words>{children}</Words>
      {off ? <span className="flex-none pl-3 text-label text-t3">{off}</span> : <Check on={on} />}
    </Menu.Item>
  );
}

type MenuSubProps = {
  picture: ReactNode;
  name: string;
  /** As a button, for a menu with no lines yet. It opens with a press. */
  button?: boolean;
  /** Beside the whole menu and level with its foot, which stays where it is as a menu that opens upward grows. */
  level?: boolean;
  /** With a field at its top, which has the keys. What is found is up to whoever draws it. */
  find?: { hint: string; value: string; onChange: (value: string) => void };
  className?: string;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
};

/** A line that opens a menu beside it. With `find`, its lines go in a MenuFound. */
export function MenuSub({ picture, name, button = false, level = false, find, className, onOpenChange, children }: MenuSubProps) {
  const trigger = useRef<HTMLElement>(null);
  const sub = (
    <Menu.SubmenuRoot onOpenChange={(open) => onOpenChange?.(open)}>
      {button ? (
        <Menu.SubmenuTrigger ref={trigger} nativeButton openOnHover={false} label={name} render={<Button look="main" />}>
          {name}
        </Menu.SubmenuTrigger>
      ) : (
        <Menu.SubmenuTrigger ref={trigger} label={name} className={`${ITEM} not-data-highlighted:data-popup-open:bg-on`}>
          <Lead>{picture}</Lead>
          <Words>{name}</Words>
          <Icon name="chevron-right" size={14} className="flex-none text-t3 transition-colors duration-120 group-data-popup-open/item:text-t1" />
        </Menu.SubmenuTrigger>
      )}
      <Menu.Portal>
        <Menu.Positioner
          sideOffset={8}
          collisionPadding={8}
          className="no-drag z-40"
          {...(level ? { align: "end", anchor: () => trigger.current?.closest("[role=menu]") ?? null } : { alignOffset: -4 })}
        >
          <Menu.Popup aria-label={name} className={`${POPUP} gap-px ${className ?? ""}`}>
            {find && (
              <label className={`${FIND} -mx-1 -mt-1 mb-1`}>
                <Icon name="search" size={15} />
                <Menu.Input autoFocus aria-label={find.hint} placeholder={find.hint} spellCheck={false} autoComplete="off" className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3" />
              </label>
            )}
            {!find && <Glide />}
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
  if (!find) return sub;
  return (
    <Menu.FilterProvider filter={null} autoHighlight value={find.value} onValueChange={(value) => find.onChange(value)}>
      {sub}
    </Menu.FilterProvider>
  );
}

/** The lines that a MenuSub with a field found. */
export const MenuFound = ({ className, children }: { className?: string; children: ReactNode }) => (
  <Menu.List className={`relative flex flex-col gap-px overflow-y-auto outline-none [scrollbar-width:none] ${className ?? ""}`}>
    <Glide />
    {children}
  </Menu.List>
);

/** Between what is alike in a menu and what is not. */
export function MenuLine() {
  return <Menu.Separator className={LINE} />;
}

/** What the lines under it are. */
export const MenuHead = ({ children }: { children: ReactNode }) => <span className="flex-none px-2.5 pt-1.5 pb-1 text-mini font-medium text-t3">{children}</span>;
