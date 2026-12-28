import { Mark } from "../../kit/Mark";
import { inkOf, type Glance } from "../../lib/plans";

/** A line for each provider: its mark, and what is left as a short bar in its colour. As wide as that, whatever the sidebar is. The numbers are in its tip. */
export function UsageBars({ shown }: { shown: readonly Glance[] }) {
  return (
    <span aria-hidden className="block px-1.5">
      {shown.map(({ provider, limit }) => (
        <span key={provider} className="flex h-4 items-center gap-1.5">
          <Mark provider={provider} size={13} />
          <span className="h-1 w-12 overflow-hidden rounded-full bg-t1/12">
            <span className="block h-full rounded-full transition-[width] duration-200 ease-out" style={{ width: `${limit.left * 100}%`, background: inkOf(provider) }} />
          </span>
        </span>
      ))}
    </span>
  );
}
