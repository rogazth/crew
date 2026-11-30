import { useEffect, useState, type DragEvent, type ReactNode, type SyntheticEvent } from "react";
import { DriverFace } from "../../chrome/DriverFace";
import { clockLeft } from "../../lib/browser/access";
import type { BrowserLease } from "../../lib/protocol";
import type { Session } from "../../lib/types";

type Props = {
  lease: BrowserLease;
  /** The session behind the lease, once the list has it. */
  driver: Session | undefined;
  /** The agent has the page: the person watches, and takes it from here. */
  locked: boolean;
  onTakeControl: () => void;
  onHandBack: () => void;
  onStop: () => void;
};

/** Control the person took runs out at the lease's end; the bar counts down from this close to it. */
const COUNTDOWN_MS = 3 * 60_000;

const swallow = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

const refuseDrop = (event: DragEvent) => {
  swallow(event);
  event.dataTransfer.dropEffect = "none";
};

/**
 * Over a page an agent holds. While the agent has it, a cover takes the
 * person's pointer (press, wheel, touch, drag and drop, right click) and the
 * page shows through, live; main never hears of it, so the agent's own input,
 * sent through CDP, is untouched. The keyboard is kept from the page by the
 * pane, which never lets it take the focus. Once the person takes control the
 * cover goes and only the bar stays.
 *
 * The bar floats over the page's foot rather than above it: a bar that pushed
 * the page down would resize it mid-action, and what the agent sees and
 * clicks would move under it. The guest never changes size for it.
 */
export function DrivenCover({ lease, driver, locked, onTakeControl, onHandBack, onStop }: Props) {
  const bar = (
    <DrivenBar lease={lease} driver={driver} locked={locked}>
      {locked ? (
        <BarAction onClick={onTakeControl}>Take control</BarAction>
      ) : (
        <BarAction onClick={onHandBack}>Hand back</BarAction>
      )}
      <BarAction onClick={onStop} title={`Stop ${lease.holder} and keep the page`}>
        Stop
      </BarAction>
    </DrivenBar>
  );
  if (!locked) return <div className="@container pointer-events-none absolute inset-0 z-[5]">{bar}</div>;
  return (
    <div
      data-driven-cover
      className="@container absolute inset-0 z-[5] cursor-not-allowed"
      onPointerDown={swallow}
      onMouseDown={swallow}
      onContextMenu={swallow}
      onWheel={(event) => event.stopPropagation()}
      onDragEnter={refuseDrop}
      onDragOver={refuseDrop}
      onDrop={swallow}
    >
      {bar}
    </div>
  );
}

/** "1:42" left of the control the person took, once it is close to running out; null before. */
function useCountdown(until: number, running: boolean): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return running && until - now <= COUNTDOWN_MS ? clockLeft(until, now) : null;
}

/** Who is using the page and for which session, or that the person has it. `children` are its actions. */
export function DrivenBar({
  lease,
  driver,
  locked,
  children,
}: {
  lease: BrowserLease;
  driver: Session | undefined;
  locked: boolean;
  children: ReactNode;
}) {
  const session = driver?.name?.trim();
  const forSession = session && session !== lease.holder ? session : null;
  const left = useCountdown(lease.until, !locked);
  return (
    <div
      role="status"
      // The bar is the person's, unlike the page under it: it takes the pointer back.
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className="pointer-events-auto absolute inset-x-0 bottom-3 mx-auto flex h-9 w-max max-w-[min(36rem,calc(100%-24px))] cursor-default items-center gap-2 rounded-full bg-surface py-1 pr-1 pl-2.5 text-[12px] text-text-muted shadow-float"
    >
      {driver && <DriverFace session={driver} className="size-4 shrink-0" />}
      {/* A long name gives way; what is happening never does. */}
      {locked ? (
        <span
          className="flex min-w-0 items-baseline whitespace-nowrap"
          title={forSession ? `${lease.holder}, for ${forSession}` : lease.holder}
        >
          <span className="min-w-0 truncate text-text">{lease.holder}</span>
          <span className="shrink-0">&nbsp;is using this page</span>
          {forSession && <span className="hidden min-w-0 truncate @[28rem]:inline">&nbsp;for {forSession}</span>}
        </span>
      ) : (
        <span className="flex min-w-0 items-baseline whitespace-nowrap" title={`${lease.holder} waits until you hand the page back${left ? `, or for ${left}` : ""}`}>
          <span className="shrink-0 text-text">You have control</span>
          {left ? (
            // The time is what matters close to the end; whose turn it becomes is in the title.
            <span className="shrink-0 tabular-nums">,&nbsp;{left} left</span>
          ) : (
            <span className="hidden min-w-0 truncate @[28rem]:inline">;&nbsp;{lease.holder} waits</span>
          )}
        </span>
      )}
      <div className="flex shrink-0 items-center gap-0.5">{children}</div>
    </div>
  );
}

export function BarAction({ onClick, title, children }: { onClick: () => void; title?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-7 shrink-0 items-center rounded-full px-2.5 text-text outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus/50"
    >
      {children}
    </button>
  );
}
