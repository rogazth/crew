import type { ComponentProps } from "react";
import { Icon, type IconName } from "./Icon";
import { PRESS } from "./press";
import { Spinner } from "./Signal";

/** `raised`, off the surface it is on. `main`, filled: one a view, for what makes something new or ends what one came to do. `quiet`, its words
 *  alone. A `main` one with nothing to do yet is pale, as Send is: faded, its ink would be a grey button of another kind. */
const LOOKS = {
  raised: "bg-card text-t1 shadow-lift hover:bg-[color-mix(in_srgb,var(--card),var(--t1)_4%)] disabled:opacity-45",
  main: "bg-ink text-onink outline-offset-[1.5px] outline-t3 hover:opacity-86 focus-visible:outline-1 disabled:bg-on disabled:text-t3",
  quiet: "text-t2 hover:bg-on hover:text-t1 disabled:opacity-45",
};

type ButtonProps = {
  look?: keyof typeof LOOKS;
  /** 28, in a row, a card or a bar. In a page's head and at the foot of a form it is 32, whatever it does. */
  small?: boolean;
  icon?: IconName;
  /** At work on what it was pressed for: it keeps its size and the focus, and takes no other press. */
  busy?: boolean;
} & ComponentProps<"button">;

/** A button with words. */
export function Button({ look = "raised", small = false, icon, busy = false, className, onClick, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      aria-busy={busy || undefined}
      onClick={busy ? undefined : onClick}
      className={`no-drag relative flex flex-none items-center justify-center rounded-r2 font-medium whitespace-nowrap ${PRESS} disabled:pointer-events-none ${small ? "h-7 px-2.5" : "h-8 px-3"} ${LOOKS[look]} ${className ?? ""}`}
      {...rest}
    >
      <span className={`flex min-w-0 items-center ${small ? "gap-1.5" : "gap-[7px]"} ${busy ? "opacity-0" : ""}`}>
        {icon && <Icon name={icon} size={14} className={look === "main" ? "" : "text-t3"} />}
        {children}
      </span>
      {busy && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner className="" />
        </span>
      )}
    </button>
  );
}
