// The providers' plan usage at the rail's foot, for the workspace on screen: a
// ring per chosen provider with what is left of its five hours, and a card with the
// account the workspace runs on for each, what is left of its windows, when
// each resets, and whether it is spent ahead of or behind an even pace.
// Mounting it also keeps the usage store fed.
import { Popover } from "@base-ui/react/popover";
import { ArrowRightIcon, GaugeIcon, RefreshCwIcon } from "lucide-react";
import { IconButton } from "./kit";
import { ProviderIcon } from "./ProviderIcon";
import {
  INDICATOR,
  STROKE,
  refreshUsage,
  tone,
  updatedLabel,
  useFreshness,
  useNow,
  useReadings,
  useSeats,
  useUsageSync,
  colorOf,
  shownInOrder,
  useRings,
  type RingConfig,
  type Reading,
  type Seat,
} from "../lib/usage";
import { hasWindows, ofProvider, ringWindow } from "../lib/usageData";
import { Tokens } from "./UsageTokens";
import { WindowRow } from "./UsageWindow";

/** `workspaceId` is the workspace on screen: each provider shows the account it runs on. */
export function UsageButton({ workspaceId, onOpenSettings }: { workspaceId: string | null; onOpenSettings: () => void }) {
  useUsageSync();
  const rings = useRings();
  const fresh = useFreshness();
  const now = useNow();
  const seats = useSeats(workspaceId, shownInOrder(rings));
  const readings = seats.flatMap((seat) => (seat.reading ? [seat.reading] : []));
  const left = readings.flatMap((reading) => {
    const window = ringWindow(reading);
    return window ? [{ name: reading.name, label: window.label.toLowerCase(), used: window.used }] : [];
  });
  const lowest = left.reduce<(typeof left)[number] | null>((best, item) => (!best || item.used > best.used ? item : best), null);
  if (seats.length === 0) return null;
  const label = left.length
    ? `Usage: ${left.map((item) => `${item.name} ${100 - item.used}% left (${item.label})`).join(", ")}`
    : "Usage";
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={350}
        aria-label={label}
        data-tauri-drag-region="false"
        className="grid size-9 shrink-0 place-items-center rounded-xl text-icon outline-none transition-colors hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50 data-popup-open:bg-selected"
      >
        {INDICATOR === "rings" || !lowest ? <Rings config={rings} readings={readings} /> : <Ring value={1 - lowest.used / 100} level={tone(lowest.used)} />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="right" align="end" sideOffset={12} className="z-50">
          <Popover.Popup className="w-[320px] origin-(--transform-origin) overflow-hidden rounded-float bg-surface text-text shadow-float outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
            <div className="flex items-center gap-2 pt-2.5 pr-2 pb-1.5 pl-4">
              <span className="text-[13px] font-semibold">Usage</span>
              <span className="ml-auto text-[11.5px] text-text-muted">{fresh.refreshing ? "Refreshing…" : updatedLabel(fresh.updatedAt, now)}</span>
              <IconButton
                icon={RefreshCwIcon}
                label="Refresh usage"
                className={`size-7 ${fresh.refreshing ? "[&_svg]:animate-spin" : ""}`}
                onClick={() => void refreshUsage(true)}
              />
            </div>
            <div className="flex flex-col divide-y divide-hairline px-2">
              {seats.map((seat) => (
                <ProviderUsage key={seat.provider} seat={seat} />
              ))}
            </div>
            <Popover.Close
              onClick={onOpenSettings}
              className="mt-1 flex w-full items-center justify-between border-t border-hairline px-4 py-2.5 text-[12px] text-text-muted outline-none transition-colors hover:bg-hover hover:text-text"
            >
              Details in settings
              <ArrowRightIcon className="size-3.5" />
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const MISSING = { "signed-out": "Not signed in", unread: "Not read yet" } as const;

/** The provider, its plan, and the account at the right: the name and, when the name does not say, who it is. */
function SeatHeader({ seat, plan }: { seat: Seat; plan: string | null }) {
  const who = [seat.account, seat.detail].filter(Boolean).join(", ");
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ProviderIcon provider={seat.provider} className="size-4 shrink-0" />
      <span className="shrink-0 text-[12.5px] font-medium">{seat.name}</span>
      {plan && <span className="shrink-0 text-[11.5px] text-text-muted capitalize">{plan}</span>}
      {seat.account && (
        <span title={who} className="ml-auto flex min-w-0 items-baseline gap-1.5 text-[11.5px]">
          <span className="truncate text-text-muted">{seat.account}</span>
          {seat.detail && <span className="truncate text-text-muted opacity-70">{seat.detail}</span>}
        </span>
      )}
    </div>
  );
}

function ProviderUsage({ seat }: { seat: Seat }) {
  const reading = seat.reading;
  if (!reading || (!hasWindows(reading) && reading.tokens === null)) {
    return (
      <div className="flex flex-col gap-1 px-2 py-2.5">
        <SeatHeader seat={seat} plan={reading?.plan ?? null} />
        <span className="pl-6 text-[11.5px] text-text-muted">{seat.missing ? MISSING[seat.missing] : "Doesn't report usage"}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 px-2 py-2.5">
      <SeatHeader seat={seat} plan={reading.plan} />
      {reading.windows.map((window) => (
        <WindowRow key={window.id} window={window} />
      ))}
      <Tokens reading={reading} />
    </div>
  );
}

function Ring({ value, level }: { value: number; level: keyof typeof STROKE }) {
  const r = 11;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative grid size-[26px] place-items-center">
      <svg viewBox="0 0 26 26" className="absolute inset-0 size-[26px] -rotate-90" aria-hidden>
        <circle cx="13" cy="13" r={r} fill="none" strokeWidth="2" className="stroke-current opacity-20" />
        <circle
          cx="13"
          cy="13"
          r={r}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value)}
          className={`${STROKE[level]} transition-[stroke-dashoffset] duration-500`}
        />
      </svg>
      <span className="text-[7.5px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
        {Math.round(value * 100)}
      </span>
    </span>
  );
}

/**
 * One ring per provider that reports usage, outermost first: full with the
 * five-hour window untouched, emptying as it is spent. With 10% or less left a
 * ring turns red, whatever its colour.
 */
export function Rings({ config, readings: only }: { config: RingConfig; /** The readings to draw; each provider's newest without. */ readings?: Reading[] }) {
  const all = useReadings();
  const readings = only ?? all;
  const rings = shownInOrder(config).flatMap((id) => {
    const reading = ofProvider(readings, id);
    const window = reading && ringWindow(reading);
    return window ? [{ id, color: colorOf(config, id), left: 100 - window.used }] : [];
  });
  if (rings.length === 0) return <GaugeIcon className="size-[18px]" aria-hidden />;
  const width = 2.75;
  const gap = 0.75;
  return (
    <svg viewBox="0 0 26 26" className="size-[26px] -rotate-90" aria-hidden>
      {rings.map((ring, index) => {
        const r = 13 - width / 2 - index * (width + gap);
        const c = 2 * Math.PI * r;
        const color = ring.left <= 10 ? "var(--color-danger)" : ring.color;
        return (
          <g key={ring.id}>
            <circle cx="13" cy="13" r={r} fill="none" strokeWidth={width} stroke={color} strokeOpacity="0.22" />
            <circle
              cx="13"
              cy="13"
              r={r}
              fill="none"
              strokeWidth={width}
              // A round cap would leave a dot on an empty ring.
              strokeLinecap={ring.left > 0 ? "round" : "butt"}
              stroke={color}
              strokeDasharray={c}
              strokeDashoffset={c * (1 - ring.left / 100)}
              className="transition-[stroke-dashoffset] duration-500"
            />
          </g>
        );
      })}
    </svg>
  );
}
