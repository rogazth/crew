import { Popover } from "@base-ui/react/popover";
import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";
import { PHONE } from "../lib/media";
import { PopCard } from "./PopCard";
import { useMedia } from "./useMedia";

type ChartDetailProps = {
  /** What it is of, by name. */
  label: string;
  /** The part of the chart that is read, or none. */
  of: Element | null;
  side: "top" | "right";
  onClose: () => void;
  children: ReactNode;
};

/** All there is to read of a part of a chart: beside it while the pointer or the keys are on it, and on a phone, where nothing floats, a drawer that a touch opens. */
export function ChartDetail({ label, of, side, onClose, children }: ChartDetailProps) {
  const phone = useMedia(PHONE);
  if (phone)
    return (
      <Popover.Root open={of !== null} onOpenChange={(open) => !open && onClose()}>
        <PopCard label={label} anchor={of}>
          <div className="overflow-y-auto px-3 pt-1 pb-3">{children}</div>
        </PopCard>
      </Popover.Root>
    );
  return (
    of && (
      <Tooltip.Root open>
        <Tooltip.Portal>
          <Tooltip.Positioner anchor={of} side={side} align={side === "right" ? "start" : "center"} sideOffset={8} collisionPadding={8} className="pointer-events-none z-210 data-anchor-hidden:hidden">
            <Tooltip.Popup aria-hidden className="w-60 rounded-r3 bg-pop p-3 text-label text-t1 shadow-float transition-opacity duration-120 ease-out starting:opacity-0">
              {children}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    )
  );
}
