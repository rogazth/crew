import type { MachineSample } from "./protocol";

export type { MachineSample };

/** How many readings are held: two hours of them, as a machine keeps. */
const KEPT = 240;
/** Two readings further apart than this have nothing known between them: the machine slept, or its Crew was stopped. */
const GAP_MS = 90_000;
/** What a reading with none before it is drawn at the end of. */
const ALONE_MS = 10 * 60_000;

/** What was held and what is new, once each and in order. */
export function joinSamples(held: readonly MachineSample[], more: readonly MachineSample[]): readonly MachineSample[] {
  const last = held.at(-1)?.at ?? -Infinity;
  const fresh = more.filter(({ at }) => at > last);
  return fresh.length === 0 ? held : [...held, ...fresh].slice(-KEPT);
}

/** One reading of an amount: when, and how much of all there is, from 0 to 1. */
export type Point = { at: number; share: number };

export const cpuPoints = (samples: readonly MachineSample[]): Point[] => samples.map(({ at, cpuPercent }) => ({ at, share: Math.min(1, cpuPercent / 100) }));
export const memoryPoints = (samples: readonly MachineSample[]): Point[] => samples.flatMap(({ at, memUsed, memTotal }) => (memTotal > 0 ? [{ at, share: Math.min(1, memUsed / memTotal) }] : []));

/** From when to when they are drawn: all there is room for, however few they are. */
export function spanOf(points: readonly Point[]): { from: number; to: number } {
  const to = points.at(-1)?.at ?? 0;
  return { from: points.length > 1 ? points[0]!.at : to - ALONE_MS, to };
}

/** How high it is drawn: a fifth, a half or all of what there is, so that little use is seen to move too. */
export function topOf(points: readonly Point[]): number {
  const most = Math.max(0, ...points.map(({ share }) => share));
  return [0.2, 0.5].find((top) => most <= top * 0.92) ?? 1;
}

/** The stretches with nothing missing inside. */
export function stretches(points: readonly Point[]): Point[][] {
  const all: Point[][] = [];
  for (const point of points) {
    const last = all.at(-1);
    if (last && point.at - last.at(-1)!.at <= GAP_MS) last.push(point);
    else all.push([point]);
  }
  return all;
}

/** What is drawn is not measured: a hundred by a hundred, pulled to the room there is, with lines that keep their width. */
export const SIDE = 100;

/** Where a reading is, in hundredths of the room. */
export function placeIn(points: readonly Point[], top: number) {
  const { from, to } = spanOf(points);
  return { x: ({ at }: Point) => ((at - from) / Math.max(1, to - from)) * SIDE, y: ({ share }: Point) => (1 - Math.min(1, share / top)) * SIDE };
}

/** The place of the reading nearest to a moment. */
export function nearest(points: readonly Point[], at: number): number {
  let best = 0;
  for (const [place, point] of points.entries()) if (Math.abs(point.at - at) < Math.abs(points[best]!.at - at)) best = place;
  return best;
}

export const percent = (share: number): string => `${Math.round(share * 100)}%`;

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** "6.3 GB", "512 GB", "1.8 TB". */
export function bytesSaid(bytes: number): string {
  let [left, unit] = [bytes, 0];
  while (left >= 1023.5 && unit < UNITS.length - 1) [left, unit] = [left / 1024, unit + 1];
  return `${left < 99.95 && unit > 2 ? Number(left.toFixed(1)) : Math.round(left)} ${UNITS[unit]}`;
}

/** "6.3 of 14.8 GB", or "900 MB of 14.8 GB". */
export function usedSaid(used: number, total: number): string {
  const [some, all] = [bytesSaid(used), bytesSaid(total)];
  const unit = all.slice(all.indexOf(" "));
  return `${some.endsWith(unit) ? some.slice(0, -unit.length) : some} of ${all}`;
}
