import { create } from "zustand";
import { useShallow } from "zustand/shallow";
import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import { choiceOf, modelsFrom, modelsOf, providerName, PROVIDERS, withFast, type Choice, type Listed, type ModelRow } from "../lib/models";
import type { FastMode, ListedModel, ProviderStatus } from "../lib/protocol";
import type { Session } from "../lib/types";
import { samePick } from "../lib/newSession";
import { isSubagent } from "./arrange";
import { sayProblem } from "./composer";
import { machineName } from "./machines";
import { rememberPick } from "./picks";
import { changeSession, useSessions } from "./sessions";
import { useChat } from "./transcripts";
import { changeUnsaid, unsaidNow, useUnsaid } from "./unsaid";

type Agents = {
  /** The providers whose command is there; null until it has said. */
  installed: string[] | null;
  listed: Listed;
  /** Claude's account there can run its models faster. */
  fast: boolean;
  status: Readonly<Record<string, ProviderStatus>>;
};

const UNKNOWN: Agents = { installed: null, listed: {}, fast: false, status: {} };

/** What can run a chat, by machine. */
export const useAgents = create<Record<string, Agents>>()(() => ({}));
export const agentsOn = (state: Record<string, Agents>, env: string): Agents => state[env] ?? UNKNOWN;

const put = (env: string, change: (held: Agents) => Partial<Agents>) =>
  useAgents.setState((state) => {
    const held = agentsOn(state, env);
    return { [env]: { ...held, ...change(held) } };
  });

/** A provider's command takes about a second to say its models, so it is asked again only after this. */
const AGAIN_MS = 5 * 60_000;
const asked = new Map<string, number>();

async function readListed(env: string, provider: string) {
  const key = `${env}\0${provider}`;
  if (Date.now() - (asked.get(key) ?? -Infinity) < AGAIN_MS) return;
  asked.set(key, Date.now());
  try {
    const rows = await client.request<ListedModel[]>("agent_models", { provider }, env);
    const models = modelsFrom(provider, rows);
    if (rows.length > 0) put(env, ({ listed, fast }) => ({ listed: { ...listed, [provider]: provider === "claude" ? withFast(models, fast) : models } }));
  } catch {
    asked.delete(key);
  }
}

function putFast(env: string, { availability }: FastMode) {
  // Cooling down, it is back by itself: what was picked stays.
  const fast = availability === "available" || availability === "cooldown";
  put(env, ({ listed }) => ({ fast, ...(listed.claude && { listed: { ...listed, claude: withFast(listed.claude, fast) } }) }));
}

/** The machines that were asked for Claude's speed. From then on they say when it changes. */
const paced = new Set<string>();
let hearsPace = false;

async function readFast(env: string) {
  if (!hearsPace) client.on("fast-mode-changed", (payload, from) => putFast(from, payload as FastMode));
  hearsPace = true;
  if (paced.has(env)) return;
  paced.add(env);
  // An older crewd knows of none.
  const mode = await client.request<FastMode>("agent_fast_mode", undefined, env).catch(() => null);
  if (mode) putFast(env, mode);
  else paced.delete(env);
}

/** crewd answers from what a provider said in the last half minute: asked again sooner, it would say the same. */
const SAME_MS = 30_000;
const said = new Map<string, number>();

async function readStatus(env: string, provider: string, refresh: boolean) {
  const key = `${env}\0${provider}`;
  if (!refresh && Date.now() - (said.get(key) ?? -Infinity) < SAME_MS) return;
  said.set(key, Date.now());
  const found = await client.request<ProviderStatus[]>("provider_status", { refresh, providers: [provider] }, env).catch((): ProviderStatus[] => {
    said.delete(key);
    return [];
  });
  const now = found.find((one) => one.id === provider);
  if (now) put(env, ({ status }) => ({ status: { ...status, [provider]: now } }));
}

let listening = false;

/** Asks how a chat's own provider is on its machine: whether it can run, and its models. */
export function readAgent(env: string, provider: string) {
  if (!listening) {
    listening = true;
    // It was installed, or signed in to, or out of, meanwhile.
    for (const event of ["provider-job", "provider-login"])
      client.on(event, (payload, from) => {
        const { provider, phase } = payload as { provider: string; phase: string };
        if (phase !== "running" && phase !== "pending" && agentsOn(useAgents.getState(), from).status[provider]) void readStatus(from, provider, true);
      });
  }
  void readListed(env, provider);
  if (provider === "claude") void readFast(env);
  void readStatus(env, provider, false);
}

/** Asks which providers a machine has. Null when it does not say. */
export async function readInstalled(env: string): Promise<string[] | null> {
  const found = await client.request<string[]>("agent_installed", { names: PROVIDERS.map(({ binary }) => binary) }, env).catch(() => null);
  if (!found) return null;
  const installed = PROVIDERS.filter(({ binary }) => found.includes(binary)).map(({ id }) => id);
  put(env, () => ({ installed }));
  return installed;
}

/** Asks for every provider a machine has, and the models of each. */
export async function readAgents(env: string) {
  const installed = (await readInstalled(env)) ?? [];
  if (installed.includes("claude")) void readFast(env);
  await Promise.all(installed.map((provider) => readListed(env, provider)));
}

/** What was picked for a chat, until its machine says it back. */
const usePicked = create<Record<string, Choice | undefined>>()(() => ({}));

/** What a chat runs with. */
export function useChoice(sessionId: string): Choice {
  const picked = usePicked((state) => state[sessionId]);
  const held = useSessions(useShallow((state) => choiceOf(state.rows[sessionId]!)));
  return picked ?? held;
}

const chosen = (sessionId: string) => usePicked.getState()[sessionId] ?? choiceOf(useSessions.getState().rows[sessionId]!);

/** The chat's machine says a change back within this. */
const HEARD_MS = 1000;

/** Changes what a chat runs with, at once. Its next turn starts with it. */
export async function choose(sessionId: string, change: (choice: Choice) => Choice) {
  const row = useSessions.getState().rows[sessionId];
  if (!row) return;
  const before = chosen(sessionId);
  const next = change(before);
  // Whoever starts the next one picked this. Not for a bot or a subagent, which are not started that way.
  if (row.kind !== "bot" && !isSubagent(row) && !samePick(before, next)) rememberPick(next);
  changeUnsaid(sessionId, { choice: next, guess: false });
  // It is made with it.
  if (unsaidNow(sessionId)?.made === false) return changeSession(sessionId, (held) => ({ ...held, ...next }));
  usePicked.setState({ [sessionId]: next });
  sayProblem(sessionId, null);
  const over = () => {
    if (usePicked.getState()[sessionId] === next) usePicked.setState({ [sessionId]: undefined });
  };
  try {
    await tell(row, next);
    setTimeout(over, HEARD_MS);
  } catch (failure) {
    over();
    sayProblem(sessionId, failure);
  }
}

async function tell({ id, kind, name, provider, description, notifications }: Session, next: Choice) {
  const { model, effort, serviceTier, autonomy } = next;
  const options = { id, model, effort, serviceTier, autonomy };
  if (next.provider === provider) return client.request("session_set_options", options);
  if (kind !== "bot") return client.request("session_switch_provider", { ...options, provider: next.provider });
  // A bot is who it is, whoever runs it: it goes on with the other in a new conversation.
  await client.request("session_update", { id, name, provider: next.provider, model, description, notifications, autonomy });
  await client.request("session_set_options", options);
}

/** The models a chat can go on with: its provider's, or everyone's where it can change. A conversation stays with who has it; a bot changes between turns. */
export function useModelRows(sessionId: string): ModelRow[] {
  const env = envOfSession(sessionId);
  const { installed, listed } = useAgents((state) => agentsOn(state, env));
  const provider = useSessions((state) => state.rows[sessionId]?.provider ?? "");
  const open = useSessions(({ rows }) => rows[sessionId]?.kind === "bot" || (rows[sessionId]?.kind === "terminal" && !rows[sessionId].providerSessionId));
  const free = useChat(sessionId, (chat) => chat.status === "ready" && !chat.working);
  const said = useChat(sessionId, (chat) => chat.rows.length > 0);
  const unsaid = useUnsaid((state) => sessionId in state);
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const any = open && (unsaid || (free && (bot || !said)));
  return any ? rowsOf(provider, installed, listed) : rowsOf(provider, null, listed);
}

/** The models something new can start with on a machine: everyone's that is there, and those of the provider it has now. */
export function useStartRows(env: string, provider: string): ModelRow[] {
  const { installed, listed } = useAgents((state) => agentsOn(state, env));
  return rowsOf(provider, installed, listed);
}

const rowsOf = (provider: string, installed: readonly string[] | null, listed: Listed): ModelRow[] =>
  PROVIDERS.map(({ id }) => id)
    .filter((id) => id === provider || (installed?.includes(id) ?? false))
    .flatMap((id) => modelsOf(id, listed).map((model) => ({ provider: id, model })));

/** Why a provider can't run on a machine, by what that one said last. Null when it can, or it is not known. */
export function agentProblem(state: Record<string, Agents>, env: string, provider: string): string | null {
  const status = agentsOn(state, env).status[provider];
  if (status?.installed === false) return `${providerName(provider)} is not installed on ${machineName(env)}`;
  if (status?.account?.signedIn === false) return `${providerName(provider)} is signed out on ${machineName(env)}`;
  return null;
}

/** The same, asked now unless it could run: what was wrong may have been put right since. */
export async function agentProblemNow(env: string, provider: string): Promise<string | null> {
  const state = useAgents.getState();
  const known = agentsOn(state, env).status[provider] !== undefined;
  if (known && agentProblem(state, env, provider) === null) return null;
  // One on its way would not be waited for.
  said.delete(`${env}\0${provider}`);
  await readStatus(env, provider, known);
  return agentProblem(useAgents.getState(), env, provider);
}
