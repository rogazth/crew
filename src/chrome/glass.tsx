// The controls of a glass sheet ("New workspace", NewWorkspace.tsx): round, without edges, one size and one hover each.
import { LoaderCircleIcon, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, Ref } from "react";

type Rest = ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> };

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-focus/50";

/** Only an icon, in a circle under the pointer. `small`, on a row. */
export function RoundButton({ icon: Glyph, label, small = false, className = "", ...rest }: Rest & { icon: LucideIcon; label: string; small?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...rest}
      className={`grid size-7 shrink-0 place-items-center rounded-full text-text-muted transition-colors hover:bg-hover hover:text-text ${FOCUS} ${className}`}
    >
      <Glyph className={small ? "size-3.5" : "size-4"} />
    </button>
  );
}

/** A way to do something, among others. */
export function Pill({ icon: Glyph, children, className = "", ...rest }: Rest & { icon?: LucideIcon }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex h-8 shrink-0 items-center gap-[7px] rounded-full bg-text/6 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-text/10 disabled:opacity-50 ${Glyph ? "pr-[13px] pl-[11px]" : "px-3.5"} ${FOCUS} ${className}`}
    >
      {Glyph && <Glyph className="size-4 text-icon" />}
      {children}
    </button>
  );
}

/** The one thing the sheet is for, as wide as it. Quiet while it can't be done. */
export function InkButton({ loading = false, disabled, children, ...rest }: Rest & { loading?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={`flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-accent text-[13.5px] font-semibold text-inverse transition-colors hover:bg-accent-hover disabled:bg-text/6 disabled:text-text-muted ${FOCUS}`}
    >
      {loading && <LoaderCircleIcon className="size-4 animate-spin" />}
      {children}
    </button>
  );
}
