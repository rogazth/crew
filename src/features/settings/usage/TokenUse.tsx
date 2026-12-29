import { useState } from "react";
import { AreaMap } from "../../../kit/AreaMap";
import { ChartDetail } from "../../../kit/ChartDetail";
import { Segmented } from "../../../kit/Segmented";
import { useMedia } from "../../../kit/useMedia";
import { PHONE } from "../../../lib/media";
import { modelLabel, providerName, type Listed } from "../../../lib/models";
import { inkOf } from "../../../lib/plans";
import type { UsageTokens } from "../../../lib/protocol";
import { groupsOf, shareSaid, tokenDays, tokensSaid, totalOf, type ModelUse } from "../../../lib/tokens";
import { useAgents } from "../../../state/models";
import { DayChart } from "./DayChart";
import { dayNamed } from "./dayNamed";
import { DayDetail, ModelDetail } from "./Details";
import { modelKey } from "./modelKey";
import { ProviderPicks } from "./ProviderPicks";

const PERIODS = [
  { id: "7", label: "7 days" },
  { id: "14", label: "14 days" },
  { id: "30", label: "30 days" },
] as const;
type Period = (typeof PERIODS)[number]["id"];

/** What is read: a part of the map, by its first model, or a day in the chart, and the part that stands for it. */
type Read = { of: Element; model: string; day?: undefined } | { of: Element; day: number; model?: undefined };

/** What the tokens went to, by model and by day. Which days and which providers is asked once, for both. */
export function TokenUse({ tokens, now }: { tokens: readonly UsageTokens[]; now: number }) {
  const [period, setPeriod] = useState<Period>("30");
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [read, setRead] = useState<Read | null>(null);
  const phone = useMedia(PHONE);
  // On a phone only a touch opens what is read, and the drawer that has it takes the keys from the part.
  const rest = (next: Read | null) => !phone && setRead(next);
  const agents = useAgents();
  const listed: Listed = Object.assign({}, ...Object.values(agents).map(({ listed }) => listed));
  const nameOf = (provider: string, model: string) => modelLabel(provider, model, listed);

  const all = tokenDays(tokens, now, Number(period));
  // Who was seen alone may have nothing in a shorter time: then all are.
  const hidden = all.providers.every(({ provider }) => off.has(provider)) ? new Set<string>() : off;
  const use = hidden.size === 0 ? all : tokenDays(tokens, now, Number(period), hidden);
  const kinds = use.providers.map((one) => ({ ...one, groups: groupsOf(one, use.total).map((models) => ({ key: modelKey(one.provider, models[0]!.model), provider: one.provider, models })) }));
  const parts = kinds.flatMap(({ groups }) => groups);
  const readPart = read?.model === undefined ? undefined : parts.find(({ key }) => key === read.model);
  const partName = (provider: string, models: readonly ModelUse[]) => (models.length === 1 ? nameOf(provider, models[0]!.model) : `${models.length} models`);
  const readDay = read?.day !== undefined && read.day < use.days.length ? read.day : undefined;
  return (
    <section aria-label="Tokens" className="mt-8 first:mt-0">
      <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3">
        <h2 className="leading-5 font-medium text-t1">Tokens</h2>
        <Segmented label="Period" options={PERIODS} value={period} onChange={setPeriod} />
      </div>
      <div className="flex flex-col rounded-r3 bg-card p-4 shadow-lift">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <span className="flex items-baseline gap-1.5 text-t2 tabular-nums">
            <span className="text-title font-medium text-t1">{tokensSaid(use.total)}</span> tokens
          </span>
          {all.providers.length > 1 && <ProviderPicks providers={all.providers} off={hidden} onChange={setOff} />}
        </div>
        {use.total > 0 && (
          <div className="mt-3">
            <AreaMap
              label="Tokens by model"
              height={parts.length === 1 ? 56 : phone ? 260 : 220}
              kinds={kinds.map(({ provider, groups }) => ({
                key: provider,
                ink: inkOf(provider),
                parts: groups.map(({ key, models }) => {
                  const total = totalOf(models);
                  const name = partName(provider, models);
                  // All that a small provider has is told by who it is.
                  const short = models.length === 1 ? name : groups.length === 1 ? providerName(provider) : `${models.length} more`;
                  const said = tokensSaid(total);
                  const share = shareSaid(total, use.total);
                  return { key, name: short, value: total, said, share, label: `${name}, ${providerName(provider)}, ${said}, ${share}` };
                }),
              }))}
              lit={read?.model ?? null}
              onLit={(model, of) => rest(model !== null && of ? { model, of } : null)}
              onTap={(model, of) => setRead({ model, of })}
            />
          </div>
        )}
        <div className="mt-7">
          <DayChart use={use} held={readDay ?? null} lit={readPart?.models.map(({ model }) => modelKey(readPart.provider, model)) ?? null} onHold={(day, of) => rest(day !== null && of ? { day, of } : null)} onTap={(day, of) => setRead({ day, of })} />
        </div>
      </div>
      <ChartDetail
        label={readPart ? partName(readPart.provider, readPart.models) : readDay !== undefined ? dayNamed(use.days, readDay) : ""}
        of={readPart || readDay !== undefined ? read!.of : null}
        side={readPart ? "top" : "right"}
        onClose={() => setRead(null)}
      >
        {readPart ? <ModelDetail provider={readPart.provider} models={readPart.models} whole={use.total} nameOf={nameOf} /> : readDay !== undefined && <DayDetail use={use} at={readDay} nameOf={nameOf} />}
      </ChartDetail>
    </section>
  );
}
