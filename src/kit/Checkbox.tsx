import { Checkbox as Base } from "@base-ui/react/checkbox";
import { Icon } from "./Icon";

const MARK = "grid size-4 flex-none place-items-center shadow-[inset_0_0_0_1px_var(--faint)] transition-[background-color,box-shadow] duration-120";

/** The box of something that is picked, among others that can be too, or the ring of the only one. `ink`: its own colour, for what a chart draws in it. */
export function PickMark({ on, only = false, ink }: { on: boolean; only?: boolean; ink?: string }) {
  return (
    <span aria-hidden style={on && ink ? { background: ink, color: "#fff" } : undefined} className={`${MARK} ${only ? "rounded-full" : "rounded-r1"} ${on ? "bg-ink text-onink shadow-none" : ""}`}>
      {on && (only ? <i className="size-1.5 rounded-full bg-onink" /> : <Icon name="check" size={12} />)}
    </span>
  );
}

/** Something to agree to, in words. They are read whole. */
export function Checkbox({ on, disabled = false, onChange, children }: { on: boolean; disabled?: boolean; onChange: (on: boolean) => void; children: string }) {
  return (
    <Base.Root
      checked={on}
      disabled={disabled}
      onCheckedChange={onChange}
      nativeButton
      render={<button type="button" />}
      className="flex min-w-0 items-center gap-2 rounded-r1 text-label text-t2 transition-colors duration-120 hover:text-t1 data-disabled:opacity-45"
    >
      <PickMark on={on} />
      <span className="min-w-0 text-left wrap-anywhere">{children}</span>
    </Base.Root>
  );
}
