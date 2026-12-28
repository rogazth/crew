import type { ComponentProps } from "react";
import { Icon, type IconName } from "../../kit/Icon";

/** The palette's own field: its first line, bare, with a line under it. `children`: what is done with it, at its end. */
export function PaletteField({ icon, children, ...rest }: { icon: IconName } & ComponentProps<"input">) {
  return (
    <label className="flex h-12 items-center gap-2.5 pr-2.5 pl-3.5 text-t3 shadow-[0_1px_var(--line)]">
      {/* Over the rows' own pictures. */}
      <span className="grid w-5 flex-none place-items-center">
        <Icon name={icon} />
      </span>
      <input autoFocus spellCheck={false} autoComplete="off" className="h-full min-w-0 flex-1 text-head text-t1 outline-none placeholder:text-t3" {...rest} />
      {children}
    </label>
  );
}
