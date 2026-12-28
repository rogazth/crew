import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";

/** One of a few that are known by how they look: each its picture, and its name under it. The chosen one has an edge of ink, which takes no room. */
export function PictureChoice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { id: T; label: string; picture: ReactNode }[]; value: T; onChange: (value: T) => void }) {
  return (
    <RadioGroup aria-label={label} value={value} onValueChange={(next) => onChange(next as T)} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} className="grid gap-3 @min-[560px]:gap-4">
      {options.map((option) => (
        <Radio.Root key={option.id} value={option.id} aria-label={option.label} className="group/picture grid gap-2 text-left outline-none">
          <span className="relative overflow-hidden rounded-r3">
            {option.picture}
            <i
              aria-hidden
              className="absolute inset-0 rounded-r3 shadow-[inset_0_0_0_1px_var(--edge)] transition-shadow duration-120 group-hover/picture:shadow-[inset_0_0_0_1px_var(--faint)] group-data-checked/picture:shadow-[inset_0_0_0_1.5px_var(--ink)]"
            />
          </span>
          <span className="justify-self-center rounded-r1 px-1.5 leading-5 font-medium text-t2 transition-colors duration-120 group-hover/picture:text-t1 group-data-checked/picture:text-t1 group-focus-visible/picture:shadow-[var(--focusring)]">{option.label}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
