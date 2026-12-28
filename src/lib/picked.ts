/** Which are chosen of a list, and the one a stretch starts from. */
export type Picked = { on: ReadonlySet<string>; from: string | null };
export const NONE: Picked = { on: new Set(), from: null };

/** What a press on `key` leaves chosen: with ⌘ it joins them or leaves them, and with ⇧ all from the one that was pressed last to it. */
export function pick(keys: readonly string[], { on, from }: Picked, key: string, { toggle = false, range = false }: { toggle?: boolean; range?: boolean }): Picked {
  if (range) {
    const [start, end] = [keys.indexOf(from ?? key), keys.indexOf(key)].sort((a, b) => a - b) as [number, number];
    // The one it started from is not there any more.
    if (start < 0) return { on: new Set([...(toggle ? on : []), key]), from: key };
    return { on: new Set([...(toggle ? on : []), ...keys.slice(start, end + 1)]), from: from ?? key };
  }
  if (!toggle) return { on: new Set([key]), from: key };
  const next = new Set(on);
  if (!next.delete(key)) next.add(key);
  return { on: next, from: key };
}
