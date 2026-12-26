import type { HistoryEntry } from "../protocol";
import { dateOf, dayName } from "../time";

/** The history as it is held to be shown: each address once, by its last visit, the last one first. */
export type Visits = readonly HistoryEntry[];
/** `at`: when it starts. */
export type Day = { at: number; name: string; visits: Visits };

const alike = (a: HistoryEntry, b: HistoryEntry) => a.urlKey === b.urlKey && a.url === b.url && a.title === b.title && a.lastVisitedAt === b.lastVisitedAt;

/** `next`, with what was there already as it was: what did not change is not drawn again. */
function sameVisits(held: Visits, next: Visits): Visits {
  const known = new Map(held.map((visit) => [visit.urlKey, visit]));
  const kept = next.map((visit) => {
    const was = known.get(visit.urlKey);
    return was && alike(was, visit) ? was : visit;
  });
  return kept.length === held.length && kept.every((visit, at) => visit === held[at]) ? held : kept;
}

/**
 * What is held once its start, `page`, is read again: what was gone to since is there, and what is gone from that stretch is not. When so much came
 * that the page does not reach what was held, only the page is left, and the rest is read on from it.
 */
export function readAgain(held: Visits, page: Visits, whole: boolean): Visits {
  const last = page.at(-1);
  if (whole || !last || !held[0] || last.lastVisitedAt > held[0].lastVisitedAt) return sameVisits(held, page);
  const read = new Set(page.map(({ urlKey }) => urlKey));
  return sameVisits(held, [...page, ...held.filter(({ urlKey, lastVisitedAt }) => lastVisitedAt <= last.lastVisitedAt && !read.has(urlKey))]);
}

/** What is held and the page after it. Two of the same moment may come twice. */
export function readOn(held: Visits, page: Visits): Visits {
  const known = new Set(held.map(({ urlKey }) => urlKey));
  return [...held, ...page.filter(({ urlKey }) => !known.has(urlKey))];
}

const startOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** By day: "Today", "Yesterday", then the date. What did not change since `before` stays the same one, each day and all of them. */
export function inDays(visits: Visits, now: number, before: readonly Day[] = []): readonly Day[] {
  const yesterday = new Date(now).setHours(-24, 0, 0, 0);
  const were = new Map(before.map((day) => [day.at, day]));
  const byDay = new Map<number, HistoryEntry[]>();
  let day: HistoryEntry[] = [];
  let [starts, ends] = [Infinity, -Infinity];
  for (const visit of visits) {
    // Most are of the same day as the one before.
    if (visit.lastVisitedAt < starts || visit.lastVisitedAt >= ends) {
      starts = startOf(visit.lastVisitedAt);
      ends = new Date(starts).setHours(24, 0, 0, 0);
      day = byDay.get(starts) ?? [];
      byDay.set(starts, day);
    }
    day.push(visit);
  }
  const days = [...byDay].map(([at, visits]) => {
    const name = at >= yesterday ? dayName(at, now) : dateOf(new Date(at), now);
    const was = were.get(at);
    return was && was.name === name && sameVisits(was.visits, visits) === was.visits ? was : { at, name, visits };
  });
  return days.length === before.length && days.every((day, at) => day === before[at]) ? before : days;
}
