import type { ReactNode } from "react";
import { slides } from "./slides";

/** How far one is: a bar for each step, filled as one gets to it. Those that are past take back to them. */
export function StepBars({ steps, now, onGo }: { steps: readonly string[]; /** Which one is open; past the last one, all are done. */ now: number; /** Null: none can be gone back to now. */ onGo: ((at: number) => void) | null }) {
  return (
    <ol aria-label="Steps" className="flex gap-2">
      {steps.map((name, at) => (
        <li key={name} aria-current={at === now ? "step" : undefined} className="min-w-0 flex-1">
          <button
            type="button"
            aria-label={at < now ? `Back to ${name}` : undefined}
            disabled={at >= now || !onGo}
            onClick={() => onGo?.(at)}
            className={`group/step relative flex w-full flex-col in-data-phone:after:absolute in-data-phone:after:inset-x-0 in-data-phone:after:-inset-y-2 gap-1.5 rounded-r1 pt-1 text-left text-mini font-medium transition-colors duration-200 enabled:hover:text-t1 ${at === now ? "text-t1" : "text-t3"}`}
          >
            <span className="h-0.5 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--t1)_9%,transparent)]">
              <span className={`block size-full origin-left rounded-full bg-ink transition-transform duration-320 ease-out ${at <= now ? "" : "scale-x-0"}`} />
            </span>
            <span className="flex min-w-0 items-center gap-1.5 pb-0.5">
              <span className="relative w-2.5 flex-none">
                <span className={`block transition-opacity duration-150 ${at < now ? "opacity-0" : ""}`}>{at + 1}</span>
                <Tick drawn={at < now} />
              </span>
              <span className="truncate">{name}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** A tick that is drawn as it comes. */
function Tick({ drawn }: { drawn: boolean }) {
  return (
    <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="absolute inset-y-0 left-0 my-auto size-2.5">
      <path d="M1.8 5.3 4 7.5 8.2 2.8" pathLength={1} strokeDasharray="1 2" className={`transition-[stroke-dashoffset,opacity] ease-out ${drawn ? "delay-100 duration-260" : "opacity-0 duration-100 [stroke-dashoffset:1]"}`} />
    </svg>
  );
}

/** Where the steps are: one goes to a side as the next one comes from the other. */
export function StepStage({ of, back, children }: { /** Which step it is. */ of: string; /** It is come back to. */ back: boolean; children: ReactNode }) {
  return (
    <div data-back={back || undefined} className="relative overflow-x-clip">
      <div key={of} ref={slides}>
        {children}
      </div>
    </div>
  );
}
