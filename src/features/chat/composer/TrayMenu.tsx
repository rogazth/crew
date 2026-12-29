import { Popover } from "@base-ui/react/popover";
import type { ReactNode } from "react";
import { Chip } from "../../../kit/Chip";
import { DrawerHead } from "../../../kit/DrawerHead";
import { POPUP, placed } from "../../../kit/popup";

type TrayMenuProps = {
  /** What it is of, for who cannot see it. */
  label: string;
  picture: ReactNode;
  /** What the tray says of it. */
  said?: ReactNode;
  onOpen?: () => void;
  children: ReactNode;
};

/** Something of the tray, and what it opens over it. */
export function TrayMenu({ label, picture, said, onOpen, children }: TrayMenuProps) {
  return (
    <Popover.Root onOpenChange={(open) => open && onOpen?.()}>
      <Popover.Trigger render={<Chip aria-label={label} data-tip={label} picture={picture} className="flex-initial" />}>{said}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...placed()} side="top" align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Popover.Popup aria-label={label} className={`${POPUP} max-w-80 min-w-56`}>
            <DrawerHead />
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
