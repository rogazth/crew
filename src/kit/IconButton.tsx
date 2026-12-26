import type { ComponentProps } from "react";
import { Icon, type IconName } from "./Icon";

/** A square button that is only an icon. `label` is what it does, for the tooltip and for who cannot see it. */
export function IconButton({ icon, label, tip = label, className, ...rest }: { icon: IconName; label: string; /** The tooltip, where the row already says of what. */ tip?: string } & Omit<ComponentProps<"button">, "children" | "aria-label" | "title">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={tip}
      className={`no-drag grid size-7 flex-none place-items-center rounded-r2 text-quiet transition-colors duration-120 enabled:hover:bg-on enabled:hover:text-t1 disabled:opacity-45 aria-expanded:bg-on aria-expanded:text-t1 aria-pressed:bg-on aria-pressed:text-t1 ${className ?? ""}`}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}
