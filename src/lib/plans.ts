import { providerName, PROVIDERS, providerOf } from "./models";
import type { PlanUsage } from "./protocol";
import type { ProviderAccount } from "./providerAccounts";
import { dayName, momentOf, timeOfDay } from "./time";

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

const DAY_MS = 86_400_000;
/** Past this nobody knows what was spent since. */
const OLD_MS = 7 * DAY_MS;
/** Under this there is little. */
export const LITTLE = 0.25;

/** It is over within the day. */
const isShort = ({ lasts }: Pick<Limit, "lasts">) => lasts !== null && lasts < DAY_MS;

/** A limit on one model alone (`seven_day_opus`): spent, the rest of the plan goes on. */
const isOfModel = ({ id }: Limit) => id.startsWith("seven_day_");

/** Those of the whole plan, the nearest first. Of two that are spent, it is the one that starts over last that keeps it so. */
function nearestOf(limits: readonly Limit[]): Limit[] {
  const whole = limits.filter((limit) => !isOfModel(limit));
  return (whole.length > 0 ? whole : limits).toSorted((a, b) => a.left - b.left || (a.left <= 0 ? (b.renewsAt ?? 0) - (a.renewsAt ?? 0) : 0));
}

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
    const [nearest] = nearestOf(limits);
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

/** What is said of a plan at a glance: the window that runs now, or the limit it has. */
export type Glance = { provider: string; limit: Limit };

/**
 * Of each plan the window that is over within the day, the 5 hours of Claude and Codex, however little is left of a longer one. Of a plan with none, as
 * Grok's, the limit it has: what says it in words says which.
 */
export const glanceOf = (inUse: readonly Left[]): Glance[] =>
  inUse.flatMap(({ provider, limits }) => {
    const short = limits.filter(isShort);
    const [limit] = nearestOf(short.length > 0 ? short : limits);
    return limit ? [{ provider, limit }] : [];
  });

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

/** What is drawn and said of a limit is what was used of it, everywhere: full is spent. With `pointsOf` it makes a hundred. */
export const usedPoints = (left: number): number => 100 - pointsOf(left);

export const usedSaid = (left: number): string => (left <= 0 ? "Limit reached" : `${usedPoints(left)}% used`);

export const leftSaid = (left: number): string => (left <= 0 ? "Limit reached" : `${pointsOf(left)}% left`);

/** "at 2:10 am" of a window that lasts hours, whatever the day it falls on. Of a longer one "today at 8:00 pm" or "Friday": the hour matters only today. */
export const renewalSaid = (at: number, lasts: number | null, now: number): string => {
  if (isShort({ lasts })) return `at ${timeOfDay(at)}`;
  return (dayName(at, now) === "Today" ? momentOf(at, now) : dayName(at, now)).replace(/^To/, "to");
};

/** "Claude, 5 hours: 38% used", or until when it is out. */
export const glanceSaid = ({ provider, limit: { label, left, renewsAt, lasts } }: Glance, now: number): string =>
  `${providerName(provider)}, ${label}: ${left > 0 ? usedSaid(left) : renewsAt !== null ? `out until ${renewalSaid(renewsAt, lasts, now).replace(/^at /, "")}` : "out"}`;

/** What the mark on a bar is. */
export const paceTip = (pace: Pace | null) => (pace ? `An even pace would leave ${pointsOf(pace.even)}%` : undefined);
