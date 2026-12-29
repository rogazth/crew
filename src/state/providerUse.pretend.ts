import type { StoreApi } from "zustand";
import type { PlanUsage, UsageSnapshot, UsageTokens } from "../lib/protocol";
import { useProviders, type ProviderAccount } from "./providerAccounts";

/** Acts out what is left of the plans of the accounts that are acted out, and what was spent where no machine counted any. */
type Uses = Record<string, UsageSnapshot>;

/** Where it is kept, beside those of machines. */
const ACTED = "acted";
const HOUR = 3_600_000;

type Shape = { id: string; label: string; used: number; inHours: number };
const FIVE = { id: "five_hour", label: "5 hours" };
const WEEK = { id: "seven_day", label: "Weekly" };
/** By who it is: each has always the same. One it does not name has no known limits, as one that was never used. */
const LIMITS: Record<string, Shape[]> = {
  "claude ana@acme.com": [
    { ...FIVE, used: 38, inHours: 3 },
    { ...WEEK, used: 21, inHours: 96 },
    { id: "seven_day_overage_included", label: "Weekly Fable", used: 54, inHours: 96 },
  ],
  "claude ana@example.com": [
    { ...FIVE, used: 9, inHours: 4 },
    { ...WEEK, used: 100, inHours: 48 },
  ],
  "codex ana@acme.com": [
    { ...FIVE, id: "primary", used: 72, inHours: 2 },
    { ...WEEK, id: "secondary", used: 44, inHours: 72 },
  ],
  "grok ana@acme.com": [{ ...WEEK, id: "primary", used: 100, inHours: 60 }],
};

function readingOf({ provider, who, plan }: ProviderAccount, now: number): PlanUsage[] {
  const shapes = LIMITS[`${provider} ${who}`];
  if (!shapes) return [];
  const hour = Math.floor(now / HOUR) * HOUR;
  const windows = shapes.map(({ id, label, used, inHours }) => ({ id, label, usedPercent: used, resetsAt: hour + inHours * HOUR, windowMinutes: label === FIVE.label ? 300 : 10_080 }));
  return [{ provider, account: who!, ...(plan && { plan }), windows, updatedAt: now, source: "api" }];
}

const two = (value: number) => String(value).padStart(2, "0");
function tokensOf(now: number): UsageTokens[] {
  const today = new Date(now);
  return Array.from({ length: 30 }, (_, back) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
    const said = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
    // Less of it on a weekend, and never twice the same.
    const much = (day.getDay() % 6 === 0 ? 0.35 : 1) * (0.55 + 0.45 * Math.abs(Math.sin(day.getDate() * 1.7)));
    const spent = (provider: string, model: string, most: number): UsageTokens => ({ provider, day: said, model, input: Math.round(most * much * 0.1), output: Math.round(most * much * 0.05), cacheWrite: Math.round(most * much * 0.1), cacheRead: Math.round(most * much * 0.75) });
    const other = Math.abs(Math.cos(day.getDate()));
    return [
      spent("claude", "claude-opus-5-5", 7_100_000),
      spent("claude", "claude-sonnet-5-5", 2_900_000 * other),
      spent("claude", "claude-haiku-5-5", 600_000 * other),
      spent("codex", "gpt-6-astra", 3_200_000 * other),
      spent("codex", "gpt-6-luna", 900_000),
      ...(back % 3 === 0 ? [spent("grok", "grok-4.5", 1_900_000 * other)] : []),
      ...(back < 12 ? [spent("opencode", "opencode/big-pickle", 1_300_000 * other)] : []),
    ];
  }).flat();
}

export function begin({ getState: get, setState: set, subscribe }: Pick<StoreApi<Uses>, "getState" | "setState" | "subscribe">) {
  const act = () => {
    const now = Date.now();
    const real = Object.entries(get()).flatMap(([id, one]) => (id === ACTED ? [] : [one]));
    const isRead = ({ provider, who }: ProviderAccount) => real.some(({ readings }) => readings.some((one) => one.provider === provider && one.account === who));
    const readings = useProviders.getState().accounts.flatMap((account) => (isRead(account) ? [] : readingOf(account, now)));
    const next = { readings, tokens: real.some(({ tokens }) => tokens.length > 0) ? [] : tokensOf(now) };
    const held = get()[ACTED];
    const bare = (one: UsageSnapshot | undefined) => JSON.stringify(one, (key, value: unknown) => (key === "updatedAt" ? 0 : value));
    if (bare(held) !== bare(next)) set({ [ACTED]: next });
  };
  act();
  subscribe(act);
  useProviders.subscribe((now, before) => now.accounts !== before.accounts && act());
}
