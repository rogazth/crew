import { Autocomplete } from "@base-ui/react/autocomplete";
import { useState } from "react";
import { useMedia } from "./useMedia";
import { PHONE } from "../lib/media";
import { clockOf, readClock } from "../lib/time";
import { Glide } from "./Glide";
import { Check } from "./Menu";
import { ITEM, POPUP } from "./popup";

const HALF_HOURS = Array.from({ length: 48 }, (_, half) => clockOf(Math.floor(half / 2), (half % 2) * 30));

const TYPED = "h-8 min-w-0 rounded-r2 bg-card px-2.5 text-t1 shadow-lift transition-shadow duration-120 outline-none focus:shadow-field disabled:opacity-60";

type TimeFieldProps = { label: string; hour: number; minute: number; disabled?: boolean; className?: string; onChange: (time: { hour: number; minute: number }) => void };

/** A time of the day: typed as it comes ("8", "8:05 pm", "20:15"), or picked from a list of half hours. */
export function TimeField({ label, hour, minute, disabled = false, className, onChange }: TimeFieldProps) {
  /** As it is typed, until it is left: then it reads as a time again. */
  const [typed, setTyped] = useState<string | null>(null);
  const now = clockOf(hour, minute);
  const near = clockOf(hour, minute < 30 ? 0 : 30);
  if (useMedia(PHONE)) return <Wheel label={label} hour={hour} minute={minute} disabled={disabled} {...(className && { className })} onChange={onChange} />;
  return (
    <Autocomplete.Root
      items={HALF_HOURS}
      mode="none"
      openOnInputClick
      disabled={disabled}
      value={typed ?? now}
      onValueChange={(text) => {
        setTyped(text);
        const time = readClock(text);
        if (time) onChange(time);
      }}
    >
      <Autocomplete.Input
        aria-label={label}
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => setTyped(null)}
        className={`${TYPED} ${className ?? ""}`}
      />
      <Autocomplete.Portal>
        <Autocomplete.Positioner align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Autocomplete.Popup className={`${POPUP} min-w-[min(var(--anchor-width),128px)]`}>
            <Autocomplete.List className="relative flex max-h-64 flex-col gap-px overflow-y-auto outline-none [scrollbar-width:none] [&>[data-glide]]:w-full!">
              <Glide />
              {HALF_HOURS.map((time) => (
                <Autocomplete.Item key={time} value={time} ref={time === near ? toMiddle : undefined} className={ITEM}>
                  <span className="flex-1">{time}</span>
                  <Check on={time === now} />
                </Autocomplete.Item>
              ))}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}

const two = (number: number) => String(number).padStart(2, "0");

/** On a phone, with the phone's own wheels. */
const Wheel = ({ label, hour, minute, disabled, className, onChange }: TimeFieldProps) => (
  <input
    type="time"
    aria-label={label}
    disabled={disabled}
    value={`${two(hour)}:${two(minute)}`}
    onChange={({ target }) => {
      const [hour, minute] = target.value.split(":").map(Number);
      if (hour !== undefined && minute !== undefined) onChange({ hour, minute });
    }}
    className={`${TYPED} ${className ?? ""}`}
  />
);

/** The list opens with the time there is in the middle. */
function toMiddle(item: HTMLElement | null) {
  const list = item?.parentElement;
  if (item && list) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
}
