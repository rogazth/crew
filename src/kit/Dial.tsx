import { Slider } from "@base-ui/react/slider";

type DialProps<T extends string> = {
  label: string;
  /** From the least to the most. */
  steps: readonly { id: T; label: string }[];
  /** Null: there is nothing to choose, and `none` says so. */
  value: T | null;
  none: string;
  onChange: (value: T) => void;
};

/** How much of something, in a few steps: by a click, a drag or the arrows. What was chosen is filled with ink. */
export function Dial<T extends string>({ label, steps, value, none, onChange }: DialProps<T>) {
  const at = Math.max(0, steps.findIndex((step) => step.id === value));
  const last = Math.max(1, steps.length - 1);
  const place = `calc((100% - 22px) * ${at / last})`;
  return (
    <Slider.Root min={0} max={last} value={at} disabled={value === null} onValueChange={(next) => steps[next] && next !== at && onChange(steps[next].id)} className="grid gap-2">
      <span className="flex justify-between leading-5">
        <Slider.Label className="text-t2">{label}</Slider.Label>
        <span className="font-medium text-t1">{value === null ? none : steps[at]?.label}</span>
      </span>
      <Slider.Control className="relative touch-none rounded-full bg-on px-[11px] data-disabled:opacity-45">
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
