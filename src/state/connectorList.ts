import { create } from "zustand";
import { client } from "../lib/client";
import { getLinks, linkOf, onConnected, reconnect, remotesLoaded, subscribeLinks } from "../lib/client/registry";
import { accountsIn } from "../lib/connectorEntries";
import { wholeAccount, wholeConnector } from "../lib/connectors";
import { isOff } from "../lib/envText";
import { PRETENDS } from "../lib/pretend";
import type { BuiltinConnector, Connector, ConnectorAccount } from "../lib/protocol";
import { findKeeper, keeperOf, readConnectors } from "./connectors";
import * as acted from "./connectors.pretend";
import { machineAnswers } from "./machineAnswers";
import { machineName } from "./machines";

export type ConnectorList = {
  /** The machine that keeps the ones on screen: everything done to one is asked there. */
  keeper: string;
  /** Every machine that keeps some. Most people have one. */
  places: readonly string[];
  /** `off`: that machine does not answer. `away`: this window has no link to it. */
  state: "loading" | "ready" | "failed" | "off" | "away";
  /** What it is called, while it is why they are not here. */
  where: string;
  connectors: Connector[];
  /** Those Crew builds in, connected or not. */
  builtins: BuiltinConnector[];
};

const NONE: ConnectorList = { keeper: "", places: [], state: "loading", where: "", connectors: [], builtins: [] };

/** Every connector the person has, whole, for the page that changes them. */
export const useConnectorList = create<ConnectorList>()(() => NONE);
export const listNow = () => useConnectorList.getState();

/** The machine the page was opened from, or that the person picked. */
let from = "";
/** Only those its chats can use: the page is of one workspace, or of something for it. */
let only = false;
let turn = 0;

/** Those that kept some when they last said: while one is off, nothing else says that there are any. */
const LAST = "crew:connectors-on";
const lastKeepers = () => (localStorage.getItem(LAST) ?? "").split("\n").filter((id) => linkOf(id) !== null);

const withActed = (envId: string, list: Connector[]) => [...list, ...(PRETENDS ? acted.actedOn(envId) : [])].map(wholeConnector);
const listOn = async (envId: string) => withActed(envId, await client.request<Connector[]>("connectors_list", {}, envId));

type Kept = { places: Map<string, Connector[]>; /** Who keeps those of the machine it was opened from. */ own: string | null; away: string | null };

/** Looks on every machine that answers for who keeps connectors. One that has none is no place of its own. */
async function look(asked: string): Promise<Kept> {
  const places = new Map<string, Connector[]>();
  let own: string | null = null;
  let away: string | null = null;
  // While that machine is off, whoever keeps its list may still answer.
  const nearest = machineAnswers(asked) === "yes" ? asked : keeperOf(asked);
  await Promise.all(
    getLinks().map(async ({ id }) => {
      if (machineAnswers(id) !== "yes" || (only && id !== nearest)) return;
      const found = await findKeeper(id).catch(() => null);
      if (id === (only ? nearest : asked)) [own, away] = [found && found.away === null ? found.keeper : null, found?.away ?? null];
      if (!found || found.away !== null || places.has(found.keeper)) return;
      const connectors = await listOn(found.keeper).catch(() => []);
      if (connectors.some((one) => accountsIn(one).length > 0)) places.set(found.keeper, connectors);
    }),
  );
  return { places, own, away };
}

/** Whether one that may keep some is still on its way. */
const WAIT_MS = 4000;
let until = 0;
const someoneComes = () => getLinks().some(({ id }) => machineAnswers(id) === "soon");

async function load() {
  const mine = ++turn;
  const said = (change: Partial<ConnectorList>) => mine === turn && useConnectorList.setState(change);
  await remotesLoaded();
  const { places, own, away } = await look(from);
  if (mine !== turn) return;
  // As its machines say it, so the places do not change their order.
  const order = getLinks().flatMap(({ id }) => (places.has(id) ? id : []));
  const { keeper: shown, state } = listNow();
  // What is on screen stays, also when its last one goes.
  const wanted = state === "ready" && machineAnswers(shown) === "yes" && !picked ? shown : own;
  const silent = lastKeepers().filter((id) => machineAnswers(id) !== "yes");
  if (!only) localStorage.setItem(LAST, [...order, ...silent].join("\n"));
  if (!only && order.length === 0 && state !== "ready") {
    const lost = silent.find((id) => isOff(linkOf(id)!));
    if (lost) return said({ keeper: lost, state: "off", where: machineName(lost) });
    // Whoever comes says so (watchConnectorList).
    if (someoneComes() && Date.now() < until) return;
  }
  if (only && !own && away === null && state !== "ready" && machineAnswers(keeperOf(from)) === "soon" && Date.now() < until) return;
  const keeper = wanted && (order.includes(wanted) || order.length === 0 || state === "ready") ? wanted : (order[0] ?? own);
  if (!keeper) {
    const link = linkOf(keeperOf(from));
    if (away !== null) said({ state: "away", where: away });
    else if (link && isOff(link)) said({ keeper: link.id, state: "off", where: machineName(link.id) });
    // What was read stays.
    else if (state !== "ready") said({ state: "failed" });
    return;
  }
  try {
    const connectors = places.get(keeper) ?? (await listOn(keeper));
    // An older crewd may build none in.
    const builtins = await client.request<BuiltinConnector[]>("builtin_list", {}, keeper).catch(() => []);
    if (mine === turn) picked = false;
    said({ keeper, places: order.includes(keeper) ? order : [keeper, ...order], state: "ready", connectors, builtins });
  } catch {
    if (state !== "ready") said({ keeper, state: "failed" });
  }
}

/** The person asked for another machine's. */
let picked = false;
export function showPlace(envId: string) {
  from = envId;
  picked = true;
  void load();
}

export const reloadConnectorList = () => {
  if (listNow().state === "off") reconnect(listNow().keeper);
  if (listNow().state !== "ready") useConnectorList.setState({ state: "loading" });
  return load();
};

/** Reads them, and hears every change, for as long as they are looked at. The answer ends it. `ofIt`: only those that machine's chats can use. */
export function watchConnectorList(envId: string, ofIt = false): () => void {
  useConnectorList.setState(NONE, true);
  from = envId;
  only = ofIt;
  picked = false;
  until = Date.now() + WAIT_MS;
  void load();
  const late = setTimeout(() => listNow().state === "loading" && void load(), WAIT_MS);
  const stops = [
    () => clearTimeout(late),
    client.on("connectors", (payload, env) => {
      if (env !== listNow().keeper || listNow().state !== "ready") return;
      useConnectorList.setState({ connectors: withActed(env, payload as Connector[]) });
      // The chats' own lists are read from the same place.
      void readConnectors(env);
    }),
    // Any of them may be the one that has them.
    onConnected(() => void load()),
    subscribeLinks(() => {
      const { keeper, state } = listNow();
      const link = linkOf(keeper);
      if (state === "ready" && link && isOff(link)) useConnectorList.setState({ state: "off", where: machineName(link.id) });
      // Nobody else is coming.
      else if (state === "loading" && !someoneComes()) void load();
    }),
  ];
  return () => stops.forEach((stop) => stop());
}

/** Asks the machine that keeps them. */
export async function ask<T>(method: string, params: object): Promise<T> {
  const { keeper } = listNow();
  if (PRETENDS && ["accountId", "connectorId"].some((key) => acted.isActed((params as Record<string, unknown>)[key]))) return acted.answer(keeper, method, params) as T;
  return client.request<T>(method, params, keeper);
}

export const connectorOf = (accountId: string): Connector | undefined => listNow().connectors.find(({ accounts }) => accounts.some(({ id }) => id === accountId));

export function putConnector(connector: Connector) {
  const whole = wholeConnector(connector);
  useConnectorList.setState(({ connectors }) => ({ connectors: connectors.some(({ id }) => id === whole.id) ? connectors.map((held) => (held.id === whole.id ? whole : held)) : [...connectors, whole] }));
}
export const dropConnector = (id: string) => useConnectorList.setState(({ connectors }) => ({ connectors: connectors.filter((held) => held.id !== id) }));

/** Changes what is held of an account, or takes it away. */
export function editAccount(accountId: string, to: (account: ConnectorAccount) => ConnectorAccount | null) {
  useConnectorList.setState(({ connectors }) => ({ connectors: connectors.map((held) => ({ ...held, accounts: held.accounts.flatMap((account) => (account.id === accountId ? (to(account) ?? []) : account)) })) }));
}
export function putAccount(said: ConnectorAccount) {
  const account = wholeAccount(said);
  useConnectorList.setState(({ connectors }) => ({
    connectors: connectors.map((held) => (held.id !== account.connectorId ? held : { ...held, accounts: held.accounts.some(({ id }) => id === account.id) ? held.accounts.map((one) => (one.id === account.id ? account : one)) : [...held.accounts, account] })),
  }));
}
