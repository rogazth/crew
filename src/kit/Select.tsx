import { Select as Base } from "@base-ui/react/select";
import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { Glide } from "./Glide";
import { ITEM, POPUP } from "./popup";

export type Option<T extends string> = { value: T; label: string; picture?: ReactNode };

type SelectProps<T extends string> = {
  label: string;
  options: readonly Option<T>[];
  value: T;
  disabled?: boolean;
  /** Said while none of them is chosen. */
  hint?: string;
  className?: string;
  onChange: (value: T) => void;
};

/** One of a list, in a field that opens it. */
export function Select<T extends string>({ label, options, value, disabled = false, hint = "", className, onChange }: SelectProps<T>) {
  const chosen = options.find((option) => option.value === value);
  return (
    <Base.Root value={value} disabled={disabled} modal={false} onValueChange={(next) => next !== null && onChange(next)}>
      <Base.Trigger
        aria-label={label}
        className={`flex h-8 min-w-0 items-center gap-2 rounded-r2 bg-card px-2.5 text-left shadow-lift transition-shadow duration-120 data-disabled:opacity-60 data-popup-open:shadow-field ${className ?? ""}`}
      >
        {chosen?.picture}
        <span className={`min-w-0 flex-1 truncate ${chosen ? "text-t1" : "text-t3"}`}>{chosen?.label ?? hint}</span>
        <Icon name="chevron-down" size={14} className="text-t3" />
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner alignItemWithTrigger={false} align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Base.Popup className={`${POPUP} min-w-[min(var(--anchor-width),224px)]`}>
            <Base.List className="relative flex max-h-72 flex-col overflow-y-auto outline-none [scrollbar-width:none] [&>[data-glide]]:w-full!">
              <Glide />
              {options.map((option) => (
                <Base.Item key={option.value} value={option.value} className={`${ITEM} pl-2.5`}>
                  {option.picture}
                  <Base.ItemText className="min-w-0 flex-1 truncate">{option.label}</Base.ItemText>
                  <span className="w-4 flex-none">
                    <Base.ItemIndicator>
                      <Icon name="check" size={15} />
                    </Base.ItemIndicator>
                  </span>
                </Base.Item>
              ))}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
