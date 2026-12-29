import { Popover } from "@base-ui/react/popover";
import type { ComponentProps, ReactNode } from "react";
import { DrawerHead } from "./DrawerHead";
import { POPUP, placed } from "./popup";

type PopCardProps = {
  label: string;
  /** What it opens from, when that is not its own button. */
  anchor?: ComponentProps<typeof Popover.Positioner>["anchor"];
  /** Where it stands by its button: under it, or beside it for what is to be seen as it is set. */
  side?: "bottom" | "right";
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
};

/** What a popover's button opens: a card with something to read or to set, where a menu has only lines. In the dark, what stands on it is lit one step more. */
export function PopCard({ label, anchor, side = "bottom", align = "start", className, children }: PopCardProps) {
  return (
    <Popover.Portal>
      <Popover.Positioner {...placed()} side={side} align={align} sideOffset={6} collisionPadding={8} collisionAvoidance={{ align: "shift" }} className="no-drag z-40" {...(anchor && { anchor })}>
        <Popover.Popup aria-label={label} className={`${POPUP} max-w-(--available-width) [--card:var(--raised)] ${className ?? ""}`}>
          <DrawerHead />
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}
