import { Switch as Base } from "@base-ui/react/switch";

const TRACK = "h-5 w-8 flex-none rounded-full bg-[color-mix(in_srgb,var(--t1)_16%,transparent)] p-0.5 transition-colors duration-180 data-checked:bg-ink";
const THUMB = "block size-4 rounded-full bg-[#fff] shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-transform duration-180 ease-out data-checked:translate-x-3 data-checked:bg-onink";

/** How it looks, at the end of a line that is what is pressed. */
export function SwitchLook({ on }: { on: boolean }) {
  const checked = on ? "" : undefined;
  return (
    <span aria-hidden data-checked={checked} className={TRACK}>
      <span data-checked={checked} className={THUMB} />
    </span>
  );
}

/** On or off, at once. */
export function Switch({ label, title, on, disabled = false, onChange }: { label: string; title?: string | undefined; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Base.Root
      aria-label={label}
      title={title}
      checked={on}
      disabled={disabled}
      onCheckedChange={onChange}
      className={`${TRACK} outline-offset-[1.5px] outline-t3 focus-visible:outline-1 data-disabled:opacity-45`}
    >
      <Base.Thumb className={THUMB} />
    </Base.Root>
  );
}
