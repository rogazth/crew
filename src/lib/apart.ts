/** Those that would read the same get what tells them apart: the first of `facts` that no two share, or else all that some differ in. Undefined for the rest. */
export function apart<T>(items: readonly T[], reads: (item: T) => string, facts: readonly ((item: T) => string | undefined)[]): (string | undefined)[] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(reads(item), [...(groups.get(reads(item)) ?? []), item]);
  return items.map((item) => {
    const twins = groups.get(reads(item))!;
    if (twins.length === 1) return undefined;
    const kinds = (fact: (item: T) => string | undefined) => new Set(twins.map(fact)).size;
    const one = facts.find((fact) => kinds(fact) === twins.length && fact(item));
    if (one) return one(item);
    const some = facts.filter((fact) => kinds(fact) > 1).flatMap((fact) => fact(item) || []);
    return some.length > 0 ? some.join(", ") : undefined;
  });
}
