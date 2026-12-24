import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactElement } from "react";

interface TipProps {
  label: string;
  keys?: string;
  side?: "right" | "bottom";
  disabled?: boolean;
  /** The element it describes, which has to accept a ref and props. */
  children: ReactElement;
}

export function Tip({ label, keys, side = "bottom", disabled = false, children }: TipProps) {
  return (
    <Tooltip.Root disabled={disabled}>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={6} collisionPadding={8} style={{ zIndex: 60 }}>
          <Tooltip.Popup className="tip">
            {label}
            {keys && <kbd>{keys}</kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
