import { hostOf, nameOfServer } from "./connectorEntries";
import type { ProviderInventory, ProviderServer, RegistryServer } from "./protocol";

/** The connectors the person's agents bring from their own setup: what each CLI has on each machine, told as one thing wherever it is. */

/** One of them in one CLI of one machine. */
export type Copy = ProviderServer & { envId: string };

export type AgentConnector = {
  /** The same on every machine: what the registry calls it, or else its name. */
  key: string;
  name: string;
  registry: RegistryServer | null;
  copies: Copy[];
};

/** What the registry says an address is. */
export type Known = Readonly<Record<string, RegistryServer | null>>;

/** What was chosen for each, by its key: on or off in Crew, on every machine. */
export type Choices = Readonly<Record<string, boolean>>;

const ORDER = ["claude", "codex", "opencode", "grok"];
const rank = (provider: string) => (ORDER.indexOf(provider) + ORDER.length + 1) % (ORDER.length + 1);

export const isOff = ({ offInCrew, state }: Pick<ProviderServer, "offInCrew" | "state">): boolean => offInCrew || state === "disabled";
/** One of claude.ai: it is signed in to there, never from here. */
export const isClaudeAi = ({ scope, transport }: Pick<ProviderServer, "scope" | "transport">): boolean => scope === "claude.ai" || transport === "claude.ai";
/** Grok can't leave one out of a session: off in Crew is off in Grok too. */
export const isOffOutside = ({ provider }: Pick<ProviderServer, "provider">): boolean => provider === "grok";
export const isRemote = ({ target }: Pick<ProviderServer, "target">): boolean => /^https?:\/\//.test(target);

/** Its name without what its CLI puts before it. */
const ownName = (name: string) => name.replace(/^claude\.ai\s+/i, "").replace(/^plugin:[^:]+:/, "");

/** One machine's, whole: an older crewd leaves out what is null. What a CLI's own app installs for itself is not the person's. */
export const copiesOf = (envId: string, inventory: readonly ProviderInventory[]): Copy[] =>
  inventory
    .flatMap(({ servers }) => servers ?? [])
    .filter(({ scope }) => scope !== "bundled")
    .map((one) => ({ ...one, envId, scope: one.scope ?? null, error: one.error ?? null, tools: one.tools ?? null, target: one.target ?? "", offInCrew: one.offInCrew ?? false }));

const wants = ({ copies }: AgentConnector, state: ProviderServer["state"]) => copies.some((copy) => !isOff(copy) && copy.state === state);
const urgency = (one: AgentConnector) => (wants(one, "needs_auth") ? 0 : wants(one, "failed") ? 1 : 2);

/** Every one there is, once: copies the registry knows as the same, or of one name. What wants the person is first. */
export function connectorsIn(copies: readonly Copy[], known: Known): AgentConnector[] {
  const knownAs = (copy: Copy) => known[copy.target] ?? null;
  // Two of the same in one CLI are two accounts, that the person tells by the names they gave them.
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const copy of copies) {
    const registry = knownAs(copy);
    if (!registry) continue;
    const at = `${registry.name}\0${copy.envId}\0${copy.provider}`;
    if (seen.has(at)) twice.add(registry.name);
    seen.add(at);
  }
  const all = new Map<string, AgentConnector>();
  for (const copy of copies.toSorted((a, b) => rank(a.provider) - rank(b.provider))) {
    const registry = knownAs(copy);
    const whole = registry !== null && !twice.has(registry.name);
    const key = whole ? `registry:${registry.name}` : ownName(copy.name).toLowerCase();
    const one = all.get(key) ?? { key, name: whole ? nameOfServer(registry) : ownName(copy.name), registry, copies: [] };
    one.copies.push(copy);
    all.set(key, one);
  }
  return [...all.values()].sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name));
}

/** On in Crew: what was chosen, or else while any copy is. */
export const isOnInCrew = ({ key, copies }: AgentConnector, choices: Choices): boolean => choices[key] ?? copies.some((copy) => !isOff(copy));

/** The copies that do not do yet what was chosen for them. */
export const astray = ({ copies }: AgentConnector, on: boolean): Copy[] => copies.filter((copy) => copy.offInCrew === on);

/** Where it runs. */
export const whereOf = (copy: ProviderServer): string => (isRemote(copy) ? hostOf(copy.target) : isClaudeAi(copy) ? "claude.ai" : copy.target);

export function parseChoices(raw: string | null): Choices {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch {
    return {};
  }
}
