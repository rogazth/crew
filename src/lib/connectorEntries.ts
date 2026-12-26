import { plainName } from "./connectors";
import { KNOWN, plainAbout } from "./knownConnectors";
import type { BuiltinConnector, Connector, ConnectorAccount, ConnectorTool, RegistryServer } from "./protocol";

/** What a connector is made from: one of the registry, one Crew builds in, or one the person has the address of. */
export type Source = { kind: "registry"; server: RegistryServer } | { kind: "builtin"; builtin: BuiltinConnector } | { kind: "address"; url: string; name: string | null };

/** The same word for it before it is connected and after. */
export function keyOfSource(source: Source): string {
  if (source.kind === "registry") return `registry:${source.server.name}`;
  return source.kind === "builtin" ? `builtin:${source.builtin.id}` : `address:${source.url}`;
}
export const keyOfConnector = ({ registryName, builtin, url }: Connector): string => (builtin ? `builtin:${builtin}` : registryName ? `registry:${registryName}` : `address:${url}`);

/** A connector as the page shows it, connected or not. What strangers wrote of it is only ever text. */
export type Entry = {
  key: string;
  name: string;
  /** What it is for. */
  about: string;
  logo: string | null;
  /** Whose it is, and where it answers. */
  maker: string;
  address: string;
  /** It answers from its maker's own site, or is Crew's. */
  trusted: boolean;
  /** Why this Crew can't connect it. */
  unavailable: string | null;
  /** What it can do, when that is known before it is connected. */
  tools: ConnectorTool[];
  source: Source;
  connector: Connector | null;
};

export function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A registry entry's name: its title without what it is, or else the word its own name is about. */
export function nameOfServer({ title, name }: Pick<RegistryServer, "title" | "name">): string {
  const said = title && plainName(title);
  if (said) return said;
  const [space = "", slug = ""] = name.split("/");
  return capital(space.startsWith("io.github.") ? slug.replace(/^mcp-|-mcp(-server)?$/g, "") : (space.split(".")[1] ?? slug));
}

/** A name for an address: the main word of where it is. */
export function nameOfAddress(address: string): string {
  return capital(
    hostOf(address)
      .replace(/:\d+$/, "")
      .replace(/^(www|mcp|api)\./, "")
      .split(".")[0] ?? "",
  );
}

/** What was typed as an address, whole; null while it is not one. Plain http is only for this computer. */
export function addressIn(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    const near = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(near && url.protocol === "http:")) return null;
    return near || /\.[^.]+$/.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

/** A publisher's own picture, for one the registry has none of. Never for an address the person typed: that is theirs. */
const iconOf = (site: string) => (/^[a-z\d-]+(\.[a-z\d-]+)+$/i.test(site) ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=128` : null);

export const entryOfServer = (server: RegistryServer): Entry => ({
  key: keyOfSource({ kind: "registry", server }),
  name: KNOWN[server.name]?.name ?? nameOfServer(server),
  about: KNOWN[server.name]?.about ?? plainAbout(server.description ?? ""),
  logo: server.iconUrl ?? iconOf(server.publisher),
  maker: server.publisher,
  address: hostOf(server.remoteUrl),
  trusted: server.firstParty,
  unavailable: null,
  tools: [],
  source: { kind: "registry", server },
  connector: null,
});

export const entryOfBuiltin = (builtin: BuiltinConnector): Entry => ({
  key: keyOfSource({ kind: "builtin", builtin }),
  name: builtin.name,
  about: builtin.description,
  logo: builtin.iconUrl ?? null,
  maker: "Crew",
  address: builtin.server,
  trusted: true,
  unavailable: builtin.unavailable ?? null,
  tools: builtin.tools ?? [],
  source: { kind: "builtin", builtin },
  connector: null,
});

/** One that is there, with what its list says of it, if it is on one. */
export function entryOfConnector(connector: Connector, listed: Entry | undefined): Entry {
  const own = connector.registryName === null && connector.builtin === null;
  const known = connector.registryName === null ? undefined : KNOWN[connector.registryName];
  return {
    key: keyOfConnector(connector),
    name: known?.name ?? listed?.name ?? (own ? connector.name : plainName(connector.name)),
    about: known?.about ?? listed?.about ?? plainAbout(connector.description),
    logo: connector.iconUrl ?? listed?.logo ?? (own ? null : iconOf(connector.publisher)),
    maker: connector.builtin ? "Crew" : own ? "" : connector.publisher,
    address: listed?.address ?? hostOf(connector.url),
    trusted: listed?.trusted ?? true,
    unavailable: listed?.unavailable ?? null,
    tools: listed?.tools ?? [],
    source: listed?.source ?? { kind: "address", url: connector.url, name: connector.name },
    connector,
  };
}

/** How an account is. `waits`: its machine is off and has its sign in, so it comes back by itself. */
export type Standing = "on" | "out" | "failed" | "waits" | "pending";

export function standingOf({ state, waitingOn }: Pick<ConnectorAccount, "state" | "waitingOn">): Standing {
  if (waitingOn) return "waits";
  if (state === "connected") return "on";
  if (state === "failed") return "failed";
  return state === "pending" ? "pending" : "out";
}

/** Those that were signed in once: one whose sign in never ended is not an account yet. */
export const accountsIn = (connector: Connector | null): ConnectorAccount[] => (connector?.accounts ?? []).filter((account) => standingOf(account) !== "pending");

/** The account of it that wants the person: signed out before one that can't be reached. */
export function wanting(connector: Connector | null): ConnectorAccount | null {
  const accounts = accountsIn(connector);
  return accounts.find((account) => standingOf(account) === "out") ?? accounts.find((account) => standingOf(account) === "failed") ?? null;
}

/** Who an account is. */
export const whoOf = ({ identity, label }: Pick<ConnectorAccount, "identity" | "label">): string => identity ?? label;

export type Place = "needs" | "on" | "free";
export function placeOf({ connector }: Entry): Place {
  if (accountsIn(connector).length === 0) return "free";
  return wanting(connector) ? "needs" : "on";
}

export type Show = "all" | "connected" | "available";
export type EntryGroup = { name: string; entries: Entry[] };

const byName = (a: Entry, b: Entry) => a.name.localeCompare(b.name);
const has = (query: string, ...texts: string[]) => texts.some((text) => text.toLowerCase().includes(query));

type Lists = {
  connectors: readonly Connector[];
  builtins: readonly BuiltinConnector[];
  /** The popular ones, or what the registry found for the query. */
  servers: readonly RegistryServer[];
};

/** Everything there is, by its key: what is there, and what can be connected. */
export function entriesOf({ connectors, builtins, servers }: Lists): Map<string, Entry> {
  const entries = new Map([...builtins.map(entryOfBuiltin), ...servers.map(entryOfServer)].map((entry) => [entry.key, entry]));
  for (const connector of connectors) {
    const entry = entryOfConnector(connector, entries.get(keyOfConnector(connector)));
    entries.set(entry.key, entry);
  }
  return entries;
}

/**
 * The page's groups. `held`: where a line was when something was done to it; it stays there while the person looks, so nothing goes from
 * under the pointer.
 */
export function groupsOf(lists: Lists, { show, query, found, held }: { show: Show; query: string; /** The servers are what a search found, and not the popular ones. */ found: boolean; held: Readonly<Record<string, Place>> }): EntryGroup[] {
  const entries = entriesOf(lists);
  const wanted = query.trim().toLowerCase();
  const at = (entry: Entry) => held[entry.key] ?? placeOf(entry);
  const there = [...entries.values()].filter(({ connector, name }) => connector && (!wanted || has(wanted, name, ...connector.accounts.map(whoOf)))).sort(byName);
  const free = [...entries.values()].filter((entry) => at(entry) === "free");
  const builtin = free.filter(({ source, name, about, unavailable }) => source.kind === "builtin" && !unavailable && (!wanted || has(wanted, source.builtin.family, name, about)));
  const listed = new Set(lists.servers.map((server) => keyOfSource({ kind: "registry", server })));
  const families = [...new Set(builtin.map(({ source }) => (source.kind === "builtin" ? source.builtin.family : "")))];
  const groups: (EntryGroup & { of: Place })[] = [
    { of: "needs", name: "Needs you", entries: there.filter((entry) => at(entry) === "needs") },
    { of: "on", name: "Connected", entries: there.filter((entry) => at(entry) === "on") },
    // Never signed in to, and on no list: there would be no other way to it.
    { of: "free", name: "Not connected", entries: there.filter((entry) => at(entry) === "free" && entry.source.kind !== "builtin" && !listed.has(entry.key)) },
    ...families.map((family) => ({ of: "free" as const, name: capital(family), entries: builtin.filter(({ source }) => source.kind === "builtin" && source.builtin.family === family) })),
    { of: "free", name: found ? "Found" : "Popular", entries: lists.servers.flatMap((server) => free.find(({ key }) => key === keyOfSource({ kind: "registry", server })) ?? []) },
  ];
  return groups.filter(({ of, entries }) => entries.length > 0 && (show === "all" || (show === "available") === (of === "free")));
}

/** A tool's name, as words. */
export function toolName({ title, name }: Pick<ConnectorTool, "title" | "name">): string {
  return title?.trim() || capital(name.replace(/[_-]+/g, " ").replace(/([a-z\d])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).trim());
}

/** What it says it does, in its first sentence. */
export function toolAbout({ description }: Pick<ConnectorTool, "description">): string {
  const line = (description ?? "").split("\n").find((one) => one.trim())?.trim() ?? "";
  return (line.split(/(?<=[.!?])\s/)[0] ?? "").replace(/\.$/, "");
}

/** Who the others of its family are signed in as, and it is not yet: it can go on as one of them. */
export function offeredAccounts(builtin: BuiltinConnector, builtins: readonly BuiltinConnector[], connectors: readonly Connector[]): string[] {
  const family = new Set(builtins.filter((one) => one.family === builtin.family).map(({ id }) => id));
  const who = (list: readonly Connector[]) => list.flatMap((one) => accountsIn(one).flatMap(({ identity }) => identity ?? []));
  const own = new Set(who(connectors.filter((one) => one.builtin === builtin.id)).map((one) => one.toLowerCase()));
  const others = who(connectors.filter((one) => one.builtin !== null && family.has(one.builtin)));
  return others.filter((one, at) => !own.has(one.toLowerCase()) && others.findIndex((other) => other.toLowerCase() === one.toLowerCase()) === at);
}

/** Why a sign in did not start, when it is that there is none for Crew: then it is asked for a key. */
export const hasNoSignIn = (problem: string): boolean => /publishes no sign-in metadata|does not let apps register|ways Crew doesn't speak|does not support PKCE/.test(problem);
