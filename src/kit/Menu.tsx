import { Menu } from "@base-ui/react/menu";
import { useRef, useState, type ReactNode } from "react";
import { matches, PHONE } from "../lib/media";
import { Clear } from "./Clear";
import { closesBehind } from "./closesBehind";
import { DrawerHead } from "./DrawerHead";
import { Glide } from "./Glide";
import { heldAt } from "./heldAt";
import { Icon, type IconName } from "./Icon";
import { FIND, ITEM, LINE, POPUP } from "./popup";

/** What a menu's button opens, as wide as what it says. */
export function MenuPopup({ align = "start", side = "bottom", stays = false, anchor, label, page, finalFocus, className, children }: { align?: "start" | "end"; className?: string; children: ReactNode } & MenuPlace) {
  return (
    <Menu.Portal>
      <Menu.Positioner side={side} align={align} sideOffset={6} collisionPadding={8} className="no-drag z-40" {...(anchor && { anchor })}>
        <Menu.Popup {...(!stays && { ref: closesBehind })} {...(label && { "aria-label": label })} {...(finalFocus !== undefined && { finalFocus })} className={`${POPUP} max-w-80 min-w-32 gap-px ${className ?? ""}`}>
          <DrawerHead title={page?.name} onBack={page?.onBack} />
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
  label?: string | undefined;
  /** What it was opened with gave its place to this. */
  page?: { name: string; onBack: () => void } | undefined;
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

/** `tells`: what its tip says and its words do not, which a phone has under them (shell/phone/phone.css). */
const Words = ({ tells, children }: { tells?: string | undefined; children: ReactNode }) => <span data-tells={tells} className="min-w-0 flex-1 truncate">{children}</span>;

type MenuItemProps = {
  icon?: IconName;
  /** In the place of an icon, for what is a thing and has its own. */
  picture?: ReactNode;
  /** It can't be undone: in red, as what it opens. */
  bad?: boolean;
  children: ReactNode;
  disabled?: boolean;
  closeOnClick?: boolean;
  onClick?: () => void;
};

/** Something a menu does. */
export function MenuItem({ icon, picture, bad = false, children, ...rest }: MenuItemProps) {
  return (
    <Menu.Item data-bad={bad || undefined} className={`${ITEM} data-bad:text-bad`} {...rest}>
      <Lead>{picture ?? (icon && <Icon name={icon} size={15} />)}</Lead>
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
      <Words tells={title === children ? undefined : title}>{children}</Words>
      {off ? <span className="flex-none pl-3 text-label text-t3">{off}</span> : <Check on={on} />}
    </Menu.Item>
  );
}

type MenuSubProps = {
  picture: ReactNode;
  name: string;
  /** What opens it, when it does not look as the other lines. */
  trigger?: string;
  /** For what opens it when it is not as wide as the menu, in the middle of its own row: beside the whole menu, with its foot level with that row. It opens
   *  and closes with a press. */
  level?: boolean;
  /** With a field at its top, which has the keys. What is found is up to whoever draws it. */
  find?: { hint: string; value: string; onChange: (value: string) => void };
  className?: string;
  onOpenChange?: (open: boolean, details: Menu.SubmenuRoot.ChangeEventDetails) => void;
  children: ReactNode;
};

/** A line that opens a menu beside it. With `find`, its lines go in a MenuFound. */
export function MenuSub({ picture, name, trigger: look, level = false, find, className, onOpenChange, children }: MenuSubProps) {
  const trigger = useRef<HTMLElement>(null);
  // It is what holds its place: the button in it may change its width while the menu is open.
  const row = useRef<HTMLDivElement>(null);
  const [beside, setBeside] = useState<ReturnType<typeof heldAt>>();
  const grow = (popup: HTMLElement | null) => growFrom(trigger.current, popup);
  const opener = (
    <Menu.SubmenuTrigger ref={trigger} openOnHover={!level} label={name} className={look ?? `${ITEM} not-data-highlighted:data-popup-open:bg-on`}>
      {look ? (
        <>
          {picture}
          {name}
        </>
      ) : (
        <>
          <Lead>{picture}</Lead>
          <Words>{name}</Words>
          <Icon name="chevron-right" size={14} className="flex-none text-t3 transition-colors duration-120 group-data-popup-open/item:text-t1" />
        </>
      )}
    </Menu.SubmenuTrigger>
  );
  const sub = (
    <Menu.SubmenuRoot
      onOpenChange={(open, details) => {
        // The menu it is in may still be opening.
        if (open && level && row.current) setBeside(heldAt(row.current, 250));
        onOpenChange?.(open, details);
      }}
    >
      {level ? (
        <div ref={row} className="flex flex-none justify-center">
          {opener}
        </div>
      ) : (
        opener
      )}
      <Menu.Portal>
        <Menu.Positioner
          collisionPadding={8}
          className="no-drag z-40"
          {...(level ? { align: "end", anchor: beside, sideOffset: ({ side }) => 8 + toEdge(row.current, side) } : { alignOffset: -4, sideOffset: 8 })}
        >
          <Menu.Popup ref={level ? grow : undefined} aria-label={name} className={`${POPUP} gap-px ${className ?? ""}`}>
            <DrawerHead />
            {find && (
              <label data-find className={`${FIND} -mx-1 -mt-1 mb-1`}>
                <Icon name="search" size={15} />
                <Menu.Input autoFocus={!matches(PHONE)} aria-label={find.hint} placeholder={find.hint} spellCheck={false} autoComplete="off" className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3" />
                <Clear />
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
    <Menu.FilterProvider filter={null} autoHighlight="always" value={find.value} onValueChange={(value) => find.onChange(value)}>
      {sub}
    </Menu.FilterProvider>
  );
}

/** How far the edge of its menu is from what is in it. */
function toEdge(inside: HTMLElement | null, side: string) {
  const menu = inside?.closest<HTMLElement>("[role=menu]");
  if (!inside || !menu) return 0;
  const [from, to] = [inside.getBoundingClientRect(), menu.getBoundingClientRect()];
  return Math.max(0, side === "left" || side === "inline-start" ? from.left - to.left : to.right - from.right);
}

/** It grows from what opened it, also where there was no room to be level with it. */
function growFrom(opener: HTMLElement | null, popup: HTMLElement | null) {
  const place = popup?.parentElement;
  if (!opener || !popup || !place) return;
  // It has its place by the next frame, and is not drawn before.
  const frame = requestAnimationFrame(() => {
    const [from, to] = [opener.getBoundingClientRect(), place.getBoundingClientRect()];
    popup.style.transformOrigin = `${from.left + from.width / 2 - to.left}px ${from.top + from.height / 2 - to.top}px`;
  });
  return () => cancelAnimationFrame(frame);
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
