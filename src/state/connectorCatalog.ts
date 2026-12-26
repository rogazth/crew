import { create } from "zustand";
import { client } from "../lib/client";
import { LOCAL } from "../lib/client/registry";
import type { RegistryServer } from "../lib/protocol";
import { listNow } from "./connectorList";

const PAGE = 40;
const MOST = 600;
const TYPING_MS = 180;

type Catalog = {
  /** What `servers` was found with: none has the popular ones. */
  query: string | null;
  servers: readonly RegistryServer[];
  /** There may be more past them. */
  more: boolean;
  /** Being looked for, or it could not be. What was found before stays meanwhile. */
  state: "looking" | "ready" | "failed";
  /** Every one seen since the window opened, by its name, so its page has it. */
  seen: Readonly<Record<string, RegistryServer>>;
};

/** What there is to connect besides what Crew builds in, from the copy of the registry a machine keeps. */
export const useCatalog = create<Catalog>()(() => ({ query: null, servers: [], more: false, state: "looking", seen: {} }));

let turn = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** This window's own machine has a copy. One that has none yet is asked for nothing: then whoever keeps the accounts may. */
async function find(text: string, limit: number): Promise<RegistryServer[]> {
  const ask = (envId: string) => client.request<RegistryServer[]>("registry_search", { text, limit }, envId);
  const { keeper } = listNow();
  const own = await ask(LOCAL).catch((failure: unknown) => {
    if (!keeper || keeper === LOCAL) throw failure;
    return [];
  });
  return own.length > 0 || !keeper || keeper === LOCAL ? own : ask(keeper);
}

async function look(query: string, limit: number) {
  const mine = ++turn;
  useCatalog.setState({ state: "looking" });
  try {
    const servers = await find(query, limit);
    if (mine !== turn) return;
    // The popular ones are never none: it has not been read yet, and can't be now.
    const state = servers.length === 0 && !query ? "failed" : "ready";
    useCatalog.setState(({ seen }) => ({ query, servers, more: query !== "" && servers.length >= limit && limit < MOST, state, seen: { ...seen, ...Object.fromEntries(servers.map((server) => [server.name, server])) } }));
  } catch {
    if (mine === turn) useCatalog.setState({ query, servers: [], more: false, state: "failed" });
  }
}

/** Looks for those words once the person stops typing. None is the popular ones, at once. */
export function lookInCatalog(typed: string) {
  clearTimeout(timer);
  const query = typed.trim();
  const { state, query: had } = useCatalog.getState();
  if (had === query && state === "ready") return void turn++;
  if (!query) return void look(query, PAGE);
  timer = setTimeout(() => void look(query, PAGE), TYPING_MS);
}

export const moreOfCatalog = () => {
  const { query, servers } = useCatalog.getState();
  if (query) void look(query, Math.min(MOST, servers.length + PAGE));
};
export const catalogAgain = () => void look(useCatalog.getState().query ?? "", PAGE);
