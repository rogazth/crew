import type { ComponentProps } from "react";
import { Icon } from "./Icon";

const BOX = "h-8 rounded-r2 bg-card px-2.5 shadow-lift transition-shadow duration-120";

/** What you type a line in. Its name is beside it, or over it. */
export function Field({ className, ...rest }: ComponentProps<"input">) {
  return <input spellCheck={false} autoComplete="off" className={`${BOX} min-w-0 text-t1 outline-none placeholder:text-t3 focus:shadow-field ${className ?? ""}`} {...rest} />;
}

/** Where a sentence or a few are written: it grows with them. */
export function TextField({ className, ...rest }: ComponentProps<"textarea">) {
  return (
    <textarea
      rows={2}
      spellCheck={false}
      className={`block w-full resize-none field-sizing-content rounded-r2 bg-card px-2.5 py-1.5 leading-5 no-mouse:py-3.25 text-t1 shadow-lift outline-none transition-shadow duration-120 placeholder:text-t3 focus:shadow-field ${className ?? ""}`}
      {...rest}
    />
  );
}

type SearchFieldProps = {
  /** As high as what is beside it in a row of tools. */
  small?: boolean;
  /** Empties it by the pointer. The keys do it with Escape. */
  onClear?: () => void;
} & ComponentProps<"input">;

/** The field that finds something in what is under it. */
export function SearchField({ small = false, onClear, className, ...rest }: SearchFieldProps) {
  const box = small ? "h-7 rounded-[6px] bg-card px-2 shadow-lift transition-shadow duration-120" : BOX;
  return (
    <label className={`${box} flex flex-none items-center ${small ? "gap-1.5" : "gap-2"} text-t3 has-[input:focus]:shadow-field ${className ?? ""}`}>
      <Icon name="search" size={15} />
      <input spellCheck={false} autoComplete="off" className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3" {...rest} />
      {onClear && rest.value && (
        <button type="button" aria-label="Clear" tabIndex={-1} className="-mr-0.5 grid size-4 flex-none place-items-center rounded-full bg-box text-t3 hover:bg-on hover:text-t1" onMouseDown={(event) => event.preventDefault()} onClick={onClear}>
          <Icon name="x" size={10} />
        </button>
      )}
    </label>
  );
}
