import { PROVIDERS, providerOf } from "./models";
import type { PlanUsage } from "./protocol";
import type { ProviderAccount } from "./providerAccounts";
import { dayName, momentOf } from "./time";

/** One limit of a plan: how much of it is left, from 0 to 1, when it starts over and how long it runs, where they are known. */
export type Limit = { id: string; label: string; left: number; renewsAt: number | null; lasts: number | null };

/** What is left of a provider's plan, by its limit that is nearest. */
export type Left = {
  key: string;
  provider: string;
  /** Whose it is, as its provider says. */
  who: string | null;
  /** Only where a provider has more than one. */
  account: string | null;
  /** What the plan is called, when its provider says. */
  plan: string | null;
  left: number;
  nearest: Limit;
  limits: readonly Limit[];
  readAt: number;
};

/** Past this nobody knows what was spent since. */
const OLD_MS = 7 * 86_400_000;
/** Under this there is little. */
export const LITTLE = 0.25;

/** A limit on one model alone (`seven_day_opus`): spent, the rest of the plan goes on. */
const isOfModel = ({ id }: Limit) => id.startsWith("seven_day_");

const placeOf = (provider: string) => PROVIDERS.findIndex(({ id }) => id === provider);

/** Of what several machines read: two that are signed in to one account say the same, and the last to look is right. */
export function plansLeft(readings: readonly PlanUsage[], now: number): Left[] {
  const last = new Map<string, PlanUsage>();
  for (const reading of readings) {
    const key = `${reading.provider} ${reading.account ?? ""}`;
    if (now - reading.updatedAt < OLD_MS && providerOf(reading.provider) && (last.get(key)?.updatedAt ?? 0) < reading.updatedAt) last.set(key, reading);
  }
  const all = [...last].flatMap(([key, { provider, account = null, plan = null, windows, updatedAt }]): Left[] => {
    const limits = windows.map(({ id, label, usedPercent, resetsAt = null, windowMinutes = null }): Limit => {
      // One that started over since it was read has all of it again.
      const over = resetsAt !== null && resetsAt <= now;
      return { id, label, left: over ? 1 : Math.min(1, Math.max(0, 1 - usedPercent / 100)), renewsAt: over ? null : resetsAt, lasts: windowMinutes && windowMinutes * 60_000 };
    });
    const whole = limits.filter((limit) => !isOfModel(limit));
    const [nearest] = (whole.length > 0 ? whole : limits).toSorted((a, b) => a.left - b.left);
    return nearest ? [{ key, provider, who: account, account, plan: plan && nameOfPlan(plan), left: nearest.left, nearest, limits, readAt: updatedAt }] : [];
  });
  return all
    .map((one) => (all.some((other) => other !== one && other.provider === one.provider) ? one : { ...one, account: null }))
    .toSorted((a, b) => placeOf(a.provider) - placeOf(b.provider) || a.key.localeCompare(b.key));
}

/** Providers say theirs as an id: "max", "prolite_plus". */
const nameOfPlan = (plan: string) => plan.charAt(0).toUpperCase() + plan.slice(1).replace(/_/g, " ");

/** The colour of a provider's plan, wherever it is drawn. */
export const inkOf = (provider: string) => `var(--plan-${provider}, var(--t2))`;

/** How many rings are told apart at the size of one. */
const RINGS = 3;

/**
 * One for each provider, by the account that the workspace runs on: its own, or the default. That another is spent stops nobody. Until it is known
 * which that is, it is the one with the most left.
 */
export function plansInUse(plans: readonly Left[], accounts: readonly ProviderAccount[], workspaceId: string): Left[] {
  return [...new Set(plans.map(({ provider }) => provider))].map((provider) => {
    const its = plans.filter((plan) => plan.provider === provider);
    const known = accounts.filter((account) => account.provider === provider);
    const used = known.find(({ workspaces }) => workspaces.includes(workspaceId)) ?? known.find(({ isDefault }) => isDefault);
    return its.find(({ who }) => who && who.toLowerCase() === used?.who?.toLowerCase()) ?? its.reduce((most, plan) => (plan.left > most.left ? plan : most));
  });
}

/** Past three they are those with the least left, and all keep their order. */
export function ringsOf(inUse: readonly Left[]): Left[] {
  const shown = new Set(inUse.toSorted((a, b) => a.left - b.left).slice(0, RINGS));
  return inUse.filter((plan) => shown.has(plan));
}

/** What would be left had a window been spent evenly, from 0 to 1, and in how long it is all spent as it goes, if that is before it starts over. */
export type Pace = { even: number; runsOutIn: number | null };

/** Before this much of a window has gone, how it was spent says nothing. */
const EARLY = 0.05;
/** This near an even pace it is one. */
const EVEN = 0.02;

/** Null when nothing can be said: no dates, a window that just started, or one that is spent. */
export function paceOf({ left, renewsAt, lasts }: Limit, now: number): Pace | null {
  if (renewsAt === null || !lasts || left <= 0) return null;
  const even = (renewsAt - now) / lasts;
  if (even <= 0 || even > 1 - EARLY) return null;
  const outIn = left < even - EVEN ? (left * (1 - even) * lasts) / (1 - left) : null;
  return { even, runsOutIn: outIn };
}

/** "40 min", "5 h", "3 days": about how long. */
export function aboutLong(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 36 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

/** In whole points. It is none only when there is none. */
export const pointsOf = (left: number): number => (left <= 0 ? 0 : Math.max(1, Math.round(left * 100)));

export const leftSaid = (left: number): string => (left <= 0 ? "Limit reached" : `${pointsOf(left)}% left`);

/** "today at 8:00 pm", "Friday": the hour matters only today. */
export const renewalSaid = (at: number, now: number): string => (dayName(at, now) === "Today" ? momentOf(at, now) : dayName(at, now)).replace(/^To/, "to");
