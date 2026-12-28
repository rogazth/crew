import { Slider } from "@base-ui/react/slider";
import type { CSSProperties } from "react";

type DialProps<T extends string> = {
  label: string;
  /** From the least to the most. */
  steps: readonly { id: T; label: string }[];
  /** Null: there is nothing to choose, and `none` says so. */
  value: T | null;
  none: string;
  /** In a row that has its name: what is chosen, and it. */
  inRow?: boolean;
  /** In a row, of how some words are written: what is chosen is written so. */
  letter?: CSSProperties | undefined;
  /** With a small A and a large one at its ends. */
  ends?: boolean;
  disabled?: boolean;
  onChange: (value: T) => void;
  /** It was let go there. */
  onDone?: (value: T) => void;
};

/** How much of something, in a few steps: by a click, a drag or the arrows. What was chosen is filled with ink. */
export function Dial<T extends string>({ label, steps, value, none, inRow = false, letter = {}, ends = false, disabled = false, onChange, onDone }: DialProps<T>) {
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
      className={inRow ? `flex max-w-full flex-none items-center ${ends ? "gap-2.5" : "w-56 gap-3"}` : "grid gap-2"}
    >
      <span className={inRow ? "flex-1 text-right text-t2 tabular-nums" : "flex justify-between leading-5"}>
        <Slider.Label className={inRow ? "sr-only" : "text-t2"}>{label}</Slider.Label>
        <span style={letter} className={inRow ? "flex justify-end leading-5 whitespace-nowrap" : "font-medium text-t1"}>
          {value === null ? none : steps[at]?.label}
        </span>
      </span>
      {ends && <End letter={letter} size={12} />}
      <Slider.Control className={`${inRow ? `w-42 flex-none ${ends ? "in-data-phone:w-36 " : ""}` : ""}relative touch-none rounded-full bg-on px-[11px] no-mouse:before:absolute no-mouse:before:inset-x-0 no-mouse:before:-inset-y-2.75 data-disabled:opacity-45`}>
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
      {ends && <End letter={letter} size={19} />}
    </Slider.Root>
  );
}

const End = ({ letter: { fontFamily }, size }: { letter: CSSProperties; size: number }) => (
  <i aria-hidden style={{ fontFamily, fontSize: size, lineHeight: 1 }} className="w-3.5 flex-none text-center text-t2 not-italic">
    A
  </i>
);
