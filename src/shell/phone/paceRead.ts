/**
 * The numbers a pace batch may carry, and nothing of the page. A test runs these on their own:
 * the rest of pace.ts listens to the phone and pulls the window in with it.
 */

/** What can be moving. `scroll` is any scroller that is neither the chat nor the list at the start. */
export const KINDS = ["chat", "list", "scroll", "pass", "drawer"] as const;
export type Kind = (typeof KINDS)[number];

/** `at`: how long into the gaps the worst one began, of the first if there is more than one. */
export type Gaps = { mid: number; p95: number; worst: number; at: number };

/** The name `phone:publish` writes on a page. */
const RELEASE = /^\d{8}-\d{6}$/;

/** The middle, the 95th and the worst of the first `count` gaps, in ms. Nearest rank. */
export function intervals(gaps: ArrayLike<number>, count: number): Gaps | null {
  if (count < 1) return null;
  const sorted: number[] = [];
  let [sum, at, longest] = [0, 0, -1];
  for (let i = 0; i < count; i++) {
    const gap = gaps[i] ?? 0;
    if (gap > longest) [at, longest] = [sum, gap];
    sum += gap;
    sorted.push(gap);
  }
  sorted.sort((a, b) => a - b);
  return { mid: rank(sorted, 0.5), p95: rank(sorted, 0.95), worst: sorted[count - 1] ?? 0, at };
}

function rank(sorted: readonly number[], p: number): number {
  const at = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length))) - 1;
  return sorted[at] ?? 0;
}

/** iOS from the agent string, major then minor then patch. Nothing else of that string is kept. */
export function iosOf(agent: string): number[] | null {
  const found = /(?:iPhone|iPad|iPod|CPU) OS (\d+)(?:_(\d+))?(?:_(\d+))?/.exec(agent);
  if (!found) return null;
  const parts: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const bit = found[i];
    if (bit === undefined) break;
    const n = Number(bit);
    if (!Number.isInteger(n)) return null;
    parts.push(n);
  }
  return parts.length > 0 ? parts : null;
}

/** That name, or null when it is any other word. */
export function releaseOf(name: unknown): string | null {
  return typeof name === "string" && RELEASE.test(name) ? name : null;
}
