import { Select as Base } from "@base-ui/react/select";
import { Fragment, type ReactNode } from "react";
import { Icon } from "./Icon";
import { closesBehind } from "./closesBehind";
import { DrawerHead } from "./DrawerHead";
import { Glide } from "./Glide";
import { Lead, MenuHead } from "./Menu";
import { FIELD, FIELD_MORE, ITEM, POPUP } from "./popup";

export type Option<T extends string> = { value: T; label: string; picture?: ReactNode; /** What it and those after it are, over it. */ head?: string; /** Why it can't be chosen, in the place of its mark. */ off?: string | null; /** A font, by its name: written in itself. */ font?: string };

type SelectProps<T extends string> = {
  label: string;
  options: readonly Option<T>[];
  value: T;
  disabled?: boolean;
  /** Said while none of them is chosen. */
  hint?: string;
  /** What is chosen is filled in the list, with no mark at its end. */
  fills?: boolean;
  className?: string;
  onChange: (value: T) => void;
};

/** One of a list, in a field that opens it. */
export function Select<T extends string>({ label, options, value, disabled = false, hint = "", fills = false, className, onChange }: SelectProps<T>) {
  const chosen = options.find((option) => option.value === value);
  return (
    <Base.Root value={value} disabled={disabled} modal={false} onValueChange={(next) => next !== null && onChange(next)}>
      <Base.Trigger
        aria-label={label}
        className={`${FIELD} ${className ?? ""}`}
      >
        {chosen?.picture && <span className="flex-none text-quiet">{chosen.picture}</span>}
        <span style={{ fontFamily: chosen?.font }} className={`min-w-0 flex-1 truncate ${chosen ? "text-t1" : "text-t3"}`}>{chosen?.label ?? hint}</span>
        <Icon name="chevron-down" size={14} className={FIELD_MORE} />
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner alignItemWithTrigger={false} align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Base.Popup ref={closesBehind} className={`${POPUP} min-w-[min(var(--anchor-width),224px)]`}>
            <DrawerHead title={label} />
            <Base.List className="relative flex max-h-72 flex-col gap-px overflow-y-auto outline-none [scrollbar-width:none] [&>[data-glide]]:w-full!">
              <Glide />
              {options.map((option) => (
                <Fragment key={option.value}>
                  {option.head && <MenuHead>{option.head}</MenuHead>}
                  <Base.Item value={option.value} disabled={Boolean(option.off)} data-fill={fills ? "one" : undefined} className={ITEM}>
                    <Lead>{option.picture}</Lead>
                    <Base.ItemText style={{ fontFamily: option.font }} className="min-w-0 flex-1 truncate">{option.label}</Base.ItemText>
                    {option.off ? (
                      <span className="flex-none pl-3 text-label text-t3">{option.off}</span>
                    ) : fills ? null : (
                      <span className="w-3.5 flex-none">
                        <Base.ItemIndicator>
                          <Icon name="check" size={14} />
                        </Base.ItemIndicator>
                      </span>
                    )}
                  </Base.Item>
                </Fragment>
              ))}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
