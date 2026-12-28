import { Slider } from "@base-ui/react/slider";

type DialProps<T extends string> = {
  label: string;
  /** From the least to the most. */
  steps: readonly { id: T; label: string }[];
  /** Null: there is nothing to choose, and `none` says so. */
  value: T | null;
  none: string;
  /** In a row that has its name: what is chosen, and it. */
  inRow?: boolean;
  disabled?: boolean;
  onChange: (value: T) => void;
  /** It was let go there. */
  onDone?: (value: T) => void;
};

/** How much of something, in a few steps: by a click, a drag or the arrows. What was chosen is filled with ink. */
export function Dial<T extends string>({ label, steps, value, none, inRow = false, disabled = false, onChange, onDone }: DialProps<T>) {
  const at = Math.max(0, steps.findIndex((step) => step.id === value));
  const last = Math.max(1, steps.length - 1);
  const place = `calc((100% - 22px) * ${at / last})`;
  return (
    <Slider.Root
      min={0}
      max={last}
      value={at}
      disabled={disabled || value === null}
      onValueChange={(next) => steps[next] && next !== at && onChange(steps[next].id)}
      onValueCommitted={(next) => steps[next] && onDone?.(steps[next].id)}
      className={inRow ? "flex w-56 max-w-full flex-none items-center gap-3" : "grid gap-2"}
    >
      <span className={inRow ? "flex-1 text-right text-t2 tabular-nums" : "flex justify-between leading-5"}>
        <Slider.Label className={inRow ? "sr-only" : "text-t2"}>{label}</Slider.Label>
        <span className={inRow ? "" : "font-medium text-t1"}>{value === null ? none : steps[at]?.label}</span>
      </span>
      <Slider.Control className={`${inRow ? "w-42 flex-none " : ""}relative touch-none rounded-full bg-on px-[11px] no-mouse:before:absolute no-mouse:before:inset-x-0 no-mouse:before:-inset-y-2.75 data-disabled:opacity-45`}>
        <i aria-hidden style={{ width: `calc(22px + ${place})` }} className="absolute inset-y-0 left-0 rounded-full bg-ink transition-[width] duration-200 ease-out" />
        <span aria-hidden className="absolute inset-0 flex items-center justify-between px-[9.5px]">
          {steps.map((step, place) => (
            <i key={step.id} className={`size-[3px] rounded-full opacity-60 ${place < at ? "bg-onink" : "bg-t3"}`} />
          ))}
        </span>
        <Slider.Track className="h-[22px]">
          <Slider.Thumb
            getAriaValueText={() => steps[at]?.label ?? ""}
            className="size-[18px] rounded-full bg-onink shadow-lift outline-offset-2 outline-t3 transition-[inset-inline-start] duration-200 ease-out has-focus-visible:outline-1"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}
