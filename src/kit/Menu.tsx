import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Glide } from "./Glide";
import { Icon, type IconName } from "./Icon";
import { ITEM, POPUP } from "./popup";

/** What a menu's button opens, as wide as what it says. */
export function MenuPopup({ align = "start", className, children }: { align?: "start" | "end"; className?: string; children: ReactNode }) {
  return (
    <Menu.Portal>
      <Menu.Positioner align={align} sideOffset={6} collisionPadding={8} className="no-drag z-40">
        <Menu.Popup className={`${POPUP} max-w-80 ${className ?? ""}`}>
          <Glide />
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

/** Something a menu does. Its words line up with the others' (`--lead`, as wide as the widest picture before them). */
export function MenuItem({ icon, children, ...rest }: { icon: IconName; children: ReactNode; disabled?: boolean; closeOnClick?: boolean; onClick?: () => void }) {
  return (
    <Menu.Item className={ITEM} {...rest}>
      <span className="grid w-(--lead,20px) flex-none place-items-center text-t3">
        <Icon name={icon} size={15} />
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </Menu.Item>
  );
}

/** Between what is alike in a menu and what is not. */
export function MenuLine() {
  return <Menu.Separator className="mx-2 my-1 h-px flex-none bg-line" />;
}
