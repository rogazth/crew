import { Checkbox } from "@base-ui/react/checkbox";
import { PickMark } from "../../../kit/Checkbox";
import { providerName } from "../../../lib/models";
import { inkOf } from "../../../lib/plans";
import { tokensSaid, type TokensOf } from "../../../lib/tokens";

type ProviderPicksProps = {
  /** All that spent any, whether they are seen or not. */
  providers: readonly TokensOf[];
  off: ReadonlySet<string>;
  onChange: (off: ReadonlySet<string>) => void;
};

/** Which providers are seen, each with what it went through: its box, in its colour, is also what says whose a colour is. One is always on, so without the last all are. */
export function ProviderPicks({ providers, off, onChange }: ProviderPicksProps) {
  const change = (provider: string, on: boolean) => {
    const next = new Set(off);
    if (on) next.delete(provider);
    else next.add(provider);
    onChange(providers.every(({ provider }) => next.has(provider)) ? new Set() : next);
  };
  return (
    <div role="group" aria-label="Providers" className="-mx-2 flex min-w-0 flex-wrap in-data-phone:grid in-data-phone:w-[calc(100%+16px)] in-data-phone:grid-cols-2">
      {providers.map(({ provider, total }) => {
        const on = !off.has(provider);
        return (
          <Checkbox.Root
            key={provider}
            checked={on}
            onCheckedChange={(next) => change(provider, next)}
            nativeButton
            render={<button type="button" />}
            className="no-drag flex h-7 flex-none items-center gap-2 rounded-r2 px-2 whitespace-nowrap transition-colors duration-120 outline-none hover:bg-on focus-visible:shadow-[var(--focusring)] in-data-phone:h-11"
          >
            <PickMark on={on} ink={inkOf(provider)} />
            <span className={on ? "text-t1" : "text-t3"}>{providerName(provider)}</span>
            <span className="text-label text-t3 tabular-nums">{tokensSaid(total)}</span>
          </Checkbox.Root>
        );
      })}
    </div>
  );
}
