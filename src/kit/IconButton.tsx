import type { ComponentProps } from "react";
import { Icon, type IconName } from "./Icon";
import { PRESS_ICON } from "./press";

/** A square button that is only an icon. `label` is what it does, for its tip (Tip.tsx) and for who cannot see it. */
export function IconButton({ icon, label, tip = label, className, ...rest }: { icon: IconName; label: string; /** The tip, where the row already says of what. */ tip?: string } & Omit<ComponentProps<"button">, "children" | "aria-label" | "title">) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={tip}
      className={`no-drag grid size-7 flex-none place-items-center rounded-r2 text-quiet ${PRESS_ICON} enabled:hover:bg-on enabled:hover:text-t1 disabled:opacity-45 aria-expanded:bg-on aria-expanded:text-t1 aria-pressed:bg-on aria-pressed:text-t1 ${className ?? ""}`}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}
