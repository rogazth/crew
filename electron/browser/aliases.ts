/** What each machine's `localhost` is called here (`<alias>.localhost`), as the window last said. */
let aliases: ReadonlyMap<string, string> | null = null;

export const setAliases = (next: ReadonlyMap<string, string>): void => void (aliases = next);

/** Null for this computer's own. Undefined while nobody has said, or for a machine nobody knows. */
export function aliasOf(machine: string): string | null | undefined {
  const alias = aliases?.get(machine);
  return alias ?? (aliases && machine === "local" ? null : undefined);
}
