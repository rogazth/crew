import { Popover } from "@base-ui/react/popover";
import { useRef, useState, type KeyboardEvent } from "react";
import { dayFrom, DAY_NAMES, isoDay } from "../lib/schedule";
import { dateOf } from "../lib/time";
import { DrawerHead } from "./DrawerHead";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { POPUP, placed } from "./popup";

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const WHOLE = new Intl.DateTimeFormat("en-US", { dateStyle: "full" });

const moved = (day: Date, days: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
/** The same day of another month, or its last one. */
function inMonth(day: Date, by: number): Date {
  const last = new Date(day.getFullYear(), day.getMonth() + by + 1, 0).getDate();
  return new Date(day.getFullYear(), day.getMonth() + by, Math.min(day.getDate(), last));
}
/** Six whole weeks from the Monday the month starts in, so its height never changes. */
function weeksOf(day: Date): Date[] {
  const first = new Date(day.getFullYear(), day.getMonth(), 1);
  return Array.from({ length: 42 }, (_, at) => moved(first, at - ((first.getDay() + 6) % 7)));
}
const KEYS: Record<string, (day: Date) => Date> = {
  ArrowLeft: (day) => moved(day, -1),
  ArrowRight: (day) => moved(day, 1),
  ArrowUp: (day) => moved(day, -7),
  ArrowDown: (day) => moved(day, 7),
  Home: (day) => moved(day, -((day.getDay() + 6) % 7)),
  End: (day) => moved(day, 6 - ((day.getDay() + 6) % 7)),
  PageUp: (day) => inMonth(day, -1),
  PageDown: (day) => inMonth(day, 1),
};

type DateFieldProps = { label: string; /** `2026-12-28` */ value: string; disabled?: boolean; className?: string; onChange: (value: string) => void };

/** A day from today on, picked from its month. The arrows go by days and weeks, Page Up and Page Down by months. */
export function DateField({ label, value, disabled = false, className, onChange }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const today = isoDay(new Date());
  /** The day the keys are on; its month is the one shown. */
  const [at, setAt] = useState(value);
  const grid = useRef<HTMLDivElement>(null);
  const month = dayFrom(at);
  const go = (to: Date) => setAt(isoDay(to) < today ? today : isoDay(to));

  const press = (event: KeyboardEvent) => {
    const to = KEYS[event.key]?.(month);
    if (!to) return;
    event.preventDefault();
    go(to);
    // Once its month is drawn.
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus());
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setAt(value < today ? today : value);
        setOpen(next);
      }}
    >
      <Popover.Trigger
        disabled={disabled}
        aria-label={`${label}: ${WHOLE.format(dayFrom(value))}`}
        className={`flex h-8 min-w-0 items-center gap-2 rounded-r2 bg-card px-2.5 text-left text-t1 shadow-lift transition-shadow duration-120 disabled:opacity-60 data-popup-open:shadow-field ${className ?? ""}`}
      >
        <span className="min-w-0 flex-1 truncate">{value === today ? "Today" : dateOf(dayFrom(value))}</span>
        <Icon name="chevron-down" size={14} className="text-t3" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...placed()} align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Popover.Popup aria-label={label} initialFocus={() => grid.current?.querySelector<HTMLElement>("[tabindex='0']") ?? true} className={`${POPUP} p-2`}>
            <DrawerHead />
            <div className="flex items-center gap-1 pb-1">
              <span aria-live="polite" className="min-w-0 flex-1 truncate pl-2 font-medium">
                {MONTH.format(month)}
              </span>
              <IconButton icon="chevron-left" label="Month before" disabled={at.slice(0, 7) <= today.slice(0, 7)} onClick={() => go(inMonth(month, -1))} />
              <IconButton icon="chevron-right" label="Month after" onClick={() => go(inMonth(month, 1))} />
            </div>
            <div aria-hidden className="grid grid-cols-7 text-center text-mini leading-7 text-t3">
              {weeksOf(month)
                .slice(0, 7)
                .map((day) => (
                  <span key={day.getDay()}>{DAY_NAMES[day.getDay()]!.slice(0, 2)}</span>
                ))}
            </div>
            <div ref={grid} role="group" aria-label={MONTH.format(month)} onKeyDown={press} className="grid grid-cols-7">
              {weeksOf(month).map((day) => {
                const iso = isoDay(day);
                const ink = iso === value ? "bg-ink text-onink" : `hover:bg-on ${day.getMonth() === month.getMonth() ? "text-t1" : "text-t3"}`;
                return (
                  <button
                    key={iso}
                    type="button"
                    tabIndex={iso === at ? 0 : -1}
                    aria-label={WHOLE.format(day)}
                    aria-pressed={iso === value}
                    aria-current={iso === today ? "date" : undefined}
                    disabled={iso < today}
                    className={`grid size-8 place-items-center rounded-r2 text-label tabular-nums disabled:text-faint disabled:hover:bg-transparent aria-[current=date]:font-strong ${ink}`}
                    onClick={() => {
                      onChange(iso);
                      setOpen(false);
                    }}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
