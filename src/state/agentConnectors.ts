import { create } from "zustand";
import { connectorsIn, copiesOf, astray, parseChoices, isRemote, type AgentConnector, type Copy, type Known } from "../lib/agentConnectors";
import { CREW_REDIRECT_URI } from "../lib/browser/bridge";
import { client } from "../lib/client";
import { EnvDown, getLinks, LOCAL, onConnected } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { openUrl } from "../lib/host";
import type { ProviderInventory, ProviderSignIn, ProviderSignInStatus, RegistryMatched } from "../lib/protocol";
import { defineSetting } from "../lib/settingsEngine/define";
import { catchRedirect, giveUpSignIn, watchSignIn, type SignInPage } from "../lib/signInPage";
import { keptSetting } from "./keptSetting";
import { machineAnswers } from "./machineAnswers";

/** What this window does to a copy. `command`: its CLI only signs in on its own, with this. */
export type Doing = { stage: "opening" | "landing" | "removing" | "looking" } | { stage: "waiting"; page: SignInPage } | { stage: "command"; command: string } | { stage: "failed"; problem: string };

type Agents = {
  /** By machine; missing until it says. */
  copies: Readonly<Record<string, Copy[]>>;
  /** Those that could not be asked. */
  failed: readonly string[];
  known: Known;
  doing: Readonly<Record<string, Doing>>;
  /** Everyone asked has answered, and what their addresses are is known: until then two of the same would show apart. */
  ready: boolean;
};

/** What the agents' own CLIs have, on every machine there is. */
export const useAgentConnectors = create<Agents>()(() => ({ copies: {}, failed: [], known: {}, doing: {}, ready: false }));
const now = useAgentConnectors.getState;

/** Whether each is on in Crew: one choice for every machine. */
export const agentChoices = keptSetting(
  defineSetting({ key: "app:server-choices", scope: "global", fallback: {}, parse: parseChoices, format: (value: Readonly<Record<string, boolean>>) => (Object.keys(value).length === 0 ? null : JSON.stringify(value)) }),
);

export const copyKey = ({ envId, provider, name }: Copy): string => `${envId}\0${provider}\0${name}`;
export const connectorsNow = ({ copies, known }: Pick<Agents, "copies" | "known">): AgentConnector[] => connectorsIn(Object.values(copies).flat(), known);

/** Asks this window's machine, which has a copy of the registry, what the addresses are. */
async function learn(copies: readonly Copy[]) {
  const urls = [...new Set(copies.filter(isRemote).map(({ target }) => target))].filter((url) => !(url in now().known));
  if (urls.length === 0) return;
  const found = await client.request<RegistryMatched[]>("registry_match", { urls }, LOCAL).catch(() => []);
  const named = new Map(found.map(({ url, server }) => [url, server]));
  useAgentConnectors.setState(({ known }) => ({ known: { ...known, ...Object.fromEntries(urls.map((url) => [url, named.get(url) ?? null])) } }));
}

async function put(envId: string, inventory: ProviderInventory[]) {
  const copies = copiesOf(envId, inventory);
  await learn(copies);
  useAgentConnectors.setState((held) => ({ copies: { ...held.copies, [envId]: copies }, failed: held.failed.filter((id) => id !== envId) }));
  follow();
}

async function read(envId: string, refresh: boolean) {
  try {
    await put(envId, await client.request<ProviderInventory[]>("provider_servers_list", { refresh }, envId));
  } catch (failure) {
    // An older crewd has no such list: that machine has nothing to say.
    if (/^Unknown method/.test(String((failure as Error).message))) return;
    useAgentConnectors.setState(({ failed }) => ({ failed: [...new Set([...failed, envId])] }));
  }
}

/** The machines whose CLIs were asked again since the window opened: that starts each of their servers, so it is done once. */
const refreshed = new Set<string>();
function look(envId: string) {
  const first = !refreshed.has(envId);
  refreshed.add(envId);
  return read(envId, first);
}

/** Reads them on every machine that answers, and hears their changes, for as long as they are looked at. The answer ends it. */
export function watchAgentConnectors(): () => void {
  const answering = getLinks().filter(({ id }) => machineAnswers(id) === "yes");
  void Promise.all([agentChoices.ready(), ...answering.map(({ id }) => look(id))]).then(() => {
    useAgentConnectors.setState({ ready: true });
    follow();
  });
  const stops = [client.on("provider-servers", (payload, envId) => void put(envId, payload as ProviderInventory[])), onConnected((envId) => void look(envId)), agentChoices.watch(follow)];
  return () => stops.forEach((stop) => stop());
}

/** Copies already told what was chosen, so one that goes on saying otherwise is not told again and again. */
const told = new Set<string>();

/** Has every copy do what was chosen for it, also on a machine that was off then. */
function follow() {
  if (!now().ready || !agentChoices.isRead()) return;
  const choices = agentChoices.now();
  for (const one of connectorsNow(now())) {
    const on = choices[one.key];
    if (on !== undefined) for (const copy of astray(one, on)) void turnCopy(copy, on);
  }
}

const editCopy = (copy: Copy, to: Partial<Copy>) =>
  useAgentConnectors.setState(({ copies }) => ({ copies: { ...copies, [copy.envId]: (copies[copy.envId] ?? []).map((one) => (copyKey(one) === copyKey(copy) ? { ...one, ...to } : one)) } }));

async function turnCopy(copy: Copy, on: boolean) {
  const mark = `${copyKey(copy)}\0${on}`;
  if (told.has(mark)) return;
  told.add(mark);
  editCopy(copy, { offInCrew: !on });
  try {
    await client.request("provider_server_off", { provider: copy.provider, name: copy.name, off: !on }, copy.envId);
  } catch (failure) {
    editCopy(copy, { offInCrew: on });
    // One that is off is told when it is back.
    if (failure instanceof EnvDown) told.delete(mark);
    else fail(copy, failure);
  }
}

/** On or off in Crew, on every machine. */
export function turnAgentConnector({ key }: AgentConnector, on: boolean) {
  told.clear();
  void agentChoices.change((choices) => ({ ...choices, [key]: on }));
}

const say = (copy: Copy, doing: Doing) => useAgentConnectors.setState((held) => ({ doing: { ...held.doing, [copyKey(copy)]: doing } }));
const done = (copy: Copy) => useAgentConnectors.setState(({ doing: { [copyKey(copy)]: _, ...doing } }) => ({ doing }));
const fail = (copy: Copy, failure: unknown) => say(copy, { stage: "failed", problem: failureText(failure).replace(/\.$/, "") });

/** Signs in to it where its CLI is, on a page in the person's browser. */
export async function signInCopy(copy: Copy) {
  const { envId, provider, name } = copy;
  const ask = <T>(method: string, params: object) => client.request<T>(method, params, envId);
  let state: string | null = null;
  const cancel = () => (state ? ask("provider_server_sign_in_cancel", { state }).catch(() => {}) : undefined);
  say(copy, { stage: "opening" });
  try {
    const how = await ask<ProviderSignIn>("provider_server_sign_in", { provider, name });
    if (how.kind === "terminal") return say(copy, { stage: "command", command: how.command.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)).join(" ") });
    ({ state } = how);
    say(copy, { stage: "waiting", page: how });
    // Crew listens for what comes back to it, and for a CLI of another machine. One on this machine listens for itself.
    if (how.redirectUri === CREW_REDIRECT_URI || envId !== LOCAL) {
      const url = await catchRedirect(how);
      if (url === null) return void (await cancel()), done(copy);
      say(copy, { stage: "landing" });
      await ask("provider_server_callback", { state, url });
    } else if (!(await watchSignIn(how, () => ask<ProviderSignInStatus>("provider_server_sign_in_status", { state })))) {
      return void (await cancel()), done(copy);
    }
    await read(envId, false);
    done(copy);
  } catch (failure) {
    void cancel();
    fail(copy, failure);
  }
}

const doingOf = (copy: Copy) => now().doing[copyKey(copy)];
export function leaveCopy(copy: Copy) {
  const doing = doingOf(copy);
  if (doing?.stage === "waiting") giveUpSignIn(doing.page.state);
  else done(copy);
}
export function openCopyPageAgain(copy: Copy) {
  const doing = doingOf(copy);
  if (doing?.stage === "waiting") void openUrl(doing.page.authUrl);
}

/** One of claude.ai is signed in to there. */
export const openClaudeAi = () => void openUrl("https://claude.ai/settings/connectors");

/** Asks its CLI again, which starts it once more. */
export async function tryCopy(copy: Copy) {
  say(copy, { stage: "looking" });
  await read(copy.envId, true);
  // The list says how it went once the CLI has: the first answer is from before.
  setTimeout(() => done(copy), 4000);
}

/** Takes it out of its CLI's own setup. Why it could not is with the copy. */
export async function removeCopy(copy: Copy) {
  say(copy, { stage: "removing" });
  try {
    await client.request("provider_server_remove", { provider: copy.provider, name: copy.name }, copy.envId);
    useAgentConnectors.setState(({ copies }) => ({ copies: { ...copies, [copy.envId]: (copies[copy.envId] ?? []).filter((one) => copyKey(one) !== copyKey(copy)) } }));
    done(copy);
  } catch (failure) {
    fail(copy, failure);
  }
}
