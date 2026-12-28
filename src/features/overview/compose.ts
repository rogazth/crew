/** What there is to look at under a new session's composer, in its order. */
export const KINDS = ["waiting", "away", "files", "coming", "usage"] as const;
export type Kind = (typeof KINDS)[number];

const NARROW: ReadonlySet<Kind> = new Set<Kind>(["coming", "usage"]);
export const isNarrow = (kind: Kind): boolean => NARROW.has(kind);

/** How many of twelve columns each card takes, so that every row is full whichever cards there are. */
export function compose(kinds: readonly Kind[]): Partial<Record<Kind, number>> {
  const narrow = kinds.filter(isNarrow);
  const wide = kinds.filter((kind) => !isNarrow(kind));
  const spans: Partial<Record<Kind, number>> = {};
  const row = (...cards: [Kind, number][]) => cards.forEach(([kind, span]) => (spans[kind] = span));
  const last = wide.at(-1);
  const [a, b] = narrow;
  // An even number of the same is halves: what is left at the end shares its row with the narrow ones.
  if (!last || (wide.length === 2 && narrow.length !== 1)) for (const kinds of [wide, narrow]) row(...kinds.map((kind): [Kind, number] => [kind, 12 / kinds.length]));
  else {
    const over = wide.slice(0, -1);
    row(...over.map((kind): [Kind, number] => [kind, 12 / over.length]));
    if (a && b) row([last, 6], [a, 3], [b, 3]);
    else if (a) row([last, 8], [a, 4]);
    else row([last, 12]);
  }
  return spans;
}
