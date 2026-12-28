import { useSyncExternalStore } from "react";
import { machineAliases, type MachineRoute } from "../lib/browser/machines";
import { getLinks, homeEnvOf, linkOf, LOCAL, subscribeLinks } from "../lib/client/registry";
import { browserHost, crewHost } from "../lib/host";
import { askAgain } from "./browserIcons";
import { machineName } from "./machines";

/** How long the window's own crewd has to say whether it is on this computer. */
const SAY_MS = 3000;

/** Whether the window's own crewd is on another computer, whose `localhost` is then not this one's. Null until it is known. */
let isAway: boolean | null = null;
let said = "";
/** Asked each time more is known. */
const waiting = new Set<() => void>();

/** The machines whose `localhost` needs another name here: this computer's does not. */
const others = () => getLinks().flatMap(({ id, name, info }) => (id !== LOCAL ? { id, name } : isAway ? { id, name: info?.hostname ?? "crew" } : []));

/** What each one's is called: `<alias>.localhost` (lib/browser/machines.ts). */
const aliases = (): Map<string, string> => machineAliases(others());

/** Main hears where each one is reached, when that changes. */
function sayRoutes() {
  const named = aliases();
  const routes = getLinks().flatMap(({ id, socksPort }): MachineRoute[] => (named.has(id) ? [{ alias: named.get(id)!, envId: id, socksPort }] : []));
  const now = JSON.stringify(routes);
  if (now === said) return;
  said = now;
  // An icon that was asked for before its machine could be reached.
  void browserHost()?.setMachines?.(routes).then(() => askAgain());
}

let started = false;
export function startBrowserMachines() {
  if (started) return;
  started = true;
  let mine: string | null = null;
  const look = () => {
    const theirs = linkOf(LOCAL)?.home;
    if (mine && theirs) isAway = mine !== theirs;
    sayRoutes();
    for (const ask of waiting) ask();
  };
  subscribeLinks(look);
  void crewHost()?.homeDir().then((home) => {
    mine = home;
    look();
  });
  look();
}

/** What the machine of that alias is called. */
export function machineOfAlias(alias: string): string {
  const found = [...aliases()].find(([, name]) => name === alias);
  return found ? machineName(found[0]) : alias;
}

const hearNames = (hear: () => void) => {
  waiting.add(hear);
  return () => void waiting.delete(hear);
};

/** The name of the machine `alias` stands for, or null while it is no machine's: `app.localhost` is this computer's. */
export const useMachineNamed = (alias: string | null): string | null =>
  useSyncExternalStore(hearNames, () => {
    const found = [...aliases()].find(([, one]) => one === alias)?.[0];
    return found === undefined ? null : (others().find(({ id }) => id === found)?.name ?? null);
  });

/** The machine a page is on: the one it was opened for, or its workspace's usual one. */
export const envOfPage = (workspaceId: string, envId?: string) => envId ?? homeEnvOf(workspaceId);

/** What a machine's `localhost` is called: null for this computer's. Undefined while nobody knows, so a page does not load another's in its place. */
export function aliasOf(envId: string): string | null | undefined {
  if (envId === LOCAL) return isAway === null ? undefined : isAway ? aliases().get(LOCAL) : null;
  return aliases().get(envId);
}

export function whenNamed(envId: string): Promise<string | null> {
  const now = aliasOf(envId);
  if (now !== undefined) return Promise.resolve(now);
  return new Promise((resolve) => {
    const settle = (alias: string | null) => {
      waiting.delete(ask);
      resolve(alias);
    };
    const ask = () => {
      const alias = aliasOf(envId);
      if (alias !== undefined) settle(alias);
    };
    waiting.add(ask);
    // An older crewd never says where it is. A machine that is not in the list yet is waited for as long as it takes.
    if (envId === LOCAL) setTimeout(() => settle(null), SAY_MS);
  });
}
