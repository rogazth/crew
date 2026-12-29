import type { ReactNode } from "react";
import { inkOf } from "../../../lib/plans";
import { providerName } from "../../../lib/models";
import { dayTotal, shareSaid, splitOf, tokensSaid, totalOf, type ModelUse, type Split, type TokenDays } from "../../../lib/tokens";
import { dayNamed } from "./dayNamed";

/** Of a provider's models in a day, how many are told by name. */
const NAMED = 5;
const KINDS: readonly (readonly [keyof Split, string])[] = [
  ["input", "Input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
];

export type NameOf = (provider: string, model: string) => string;

export const Amount = ({ name, many, className = "text-t2" }: { name: ReactNode; many: string; className?: string }) => (
  <span className={`flex items-center gap-3 leading-5 ${className}`}>
    <span className="flex min-w-0 flex-1 items-center gap-2">{name}</span>
    <span className="flex-none tabular-nums">{many}</span>
  </span>
);

const Word = ({ children }: { children: string }) => <span className="truncate">{children}</span>;
const Swatch = ({ provider }: { provider: string }) => <i className="size-2 flex-none rounded-[2px]" style={{ background: inkOf(provider) }} />;

/** What kind of tokens they were. */
const Kinds = ({ split }: { split: Split }) => (
  <span className="mt-2 flex flex-col border-t border-line pt-2">
    {KINDS.map(([kind, name]) => (
      <Amount key={kind} name={name} many={tokensSaid(split[kind])} className="text-t3" />
    ))}
  </span>
);

const Head = ({ name, total }: { name: ReactNode; total: number }) => <Amount name={name} many={tokensSaid(total)} className="mb-1 font-medium text-t1" />;

/** One day: each provider with its models, and what kind of tokens they were. */
export function DayDetail({ use: { days, providers, splits }, at, nameOf }: { use: TokenDays; at: number; nameOf: NameOf }) {
  const total = dayTotal(providers, at);
  return (
    <span className="flex flex-col">
      <Head name={dayNamed(days, at)} total={total} />
      {providers.map(({ provider, byDay, models }) => {
        const its = models.filter(({ byDay }) => byDay[at]! > 0).toSorted((a, b) => b.byDay[at]! - a.byDay[at]!);
        const rest = its.slice(NAMED);
        // Its only one is told with it: both spent the same.
        const only = its.length === 1 ? its[0]!.model : null;
        return (
          its.length > 0 && (
            <span key={provider} className="mt-1 flex flex-col">
              <Amount name={<><Swatch provider={provider} /> <span className="flex-none">{providerName(provider)}</span> {only !== null && <span className="truncate text-t2">{nameOf(provider, only)}</span>}</>} many={tokensSaid(byDay[at]!)} className="text-t1" />
              {only === null && its.slice(0, NAMED).map(({ model, byDay }) => (
                <Amount key={model} name={<Word>{nameOf(provider, model)}</Word>} many={tokensSaid(byDay[at]!)} className="pl-4 text-t2" />
              ))}
              {rest.length > 0 && <Amount name={`${rest.length} more`} many={tokensSaid(rest.reduce((sum, { byDay }) => sum + byDay[at]!, 0))} className="pl-4 text-t2" />}
            </span>
          )
        );
      })}
      {total > 0 && <Kinds split={splits[at]!} />}
    </span>
  );
}

/** A model in all of the days, or some that are small and told together: whose they are, how much of the whole, and what kind of tokens they were. */
export function ModelDetail({ provider, models, whole, nameOf }: { provider: string; models: readonly ModelUse[]; whole: number; nameOf: NameOf }) {
  const total = totalOf(models);
  const [only, ...others] = models;
  return (
    <span className="flex flex-col">
      <Head name={<Word>{others.length === 0 ? nameOf(provider, only!.model) : `${models.length} models`}</Word>} total={total} />
      <Amount name={<><Swatch provider={provider} /> {providerName(provider)}</>} many={shareSaid(total, whole)} />
      {others.length > 0 && models.map(({ model, total }) => <Amount key={model} name={<Word>{nameOf(provider, model)}</Word>} many={tokensSaid(total)} className="pl-4 text-t2" />)}
      <Kinds split={splitOf(models)} />
    </span>
  );
}
