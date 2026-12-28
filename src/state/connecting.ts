import { create } from "zustand";
import { hasNoSignIn, keyOfConnector, keyOfSource, type Source } from "../lib/connectorEntries";
import { failureText } from "../lib/failure";
import { openUrl } from "../lib/host";
import { PRETENDS } from "../lib/pretend";
import type { Connector, ConnectorAccount, SignIn } from "../lib/protocol";
import { catchRedirect, giveUpSignIn } from "../lib/signInPage";
import * as acted from "./connectors.pretend";
import { can } from "./machineCan";
import { ask, dropConnector, listNow, putAccount, putConnector } from "./connectorList";

/** `waiting`: for the person, in their browser. `landing`: they came back. `key`: it has no sign in of its own, and asks for a key. */
export type Flow = { stage: "opening" | "waiting" | "landing" } | { stage: "key" | "failed"; problem: string | null };

/** What is being connected, by the connector's key, or `account:` and the id of one that signs in again. It goes on whatever page is open. */
export const useFlows = create<Record<string, Flow>>()(() => ({}));
export const flowOfAccount = (id: string) => `account:${id}`;

type How = { workspaces: string[] | null; loginHint?: string | null; accountId?: string | null };
type Attempt = { how: How; source: Source | null; connectorId: string | null; page: SignIn | null; left: boolean };
/** What each needs to go on. The page's address has the sign in's own secret in it, so it is on no store. */
const attempts = new Map<string, Attempt>();

const isLive = (flow: Flow | undefined) => flow !== undefined && flow.stage !== "failed" && flow.stage !== "key";
const say = (key: string, flow: Flow) => useFlows.setState({ [key]: flow });
function end(key: string) {
  attempts.delete(key);
  useFlows.setState(({ [key]: _, ...rest }) => rest, true);
}

/** Why it did not go well, without what the person knows: which one it is, and that it was a sign in. */
function whyOf(failure: unknown): string {
  const raw = failure instanceof Error ? failure.message : String(failure);
  if (/^The sign-in was declined/.test(raw)) return "It was not allowed";
  const text = failureText(raw.replace(/^Couldn't (start the sign-in|connect) to .*?: /, ""));
  return text.replace(/\.$/, "");
}

const addOf = (source: Source) => ({
  registryName: source.kind === "registry" ? source.server.name : null,
  ...(source.kind === "registry" && { server: source.server }),
  builtin: source.kind === "builtin" ? source.builtin.id : null,
  url: source.kind === "address" ? source.url : null,
  name: source.kind === "address" ? source.name : null,
});

/** One that was only there to be signed in to goes when it was not. */
async function undo(connectorId: string) {
  const held = listNow().connectors.find(({ id }) => id === connectorId);
  if (held?.accounts.some(({ state }) => state !== "pending")) return;
  dropConnector(connectorId);
  await ask("connector_remove", { connectorId }).catch(() => {});
}

/** Whether the person came back signed in. */
async function throughBrowser(key: string, attempt: Attempt, connectorId: string): Promise<boolean> {
  const { workspaces, loginHint = null, accountId = null } = attempt.how;
  const page = await ask<SignIn>("connector_connect", { connectorId, accountId, label: null, loginHint, workspaces });
  const { state } = page;
  const cancel = () => ask("sign_in_cancel", { state }).catch(() => {});
  if (attempt.left) return void (await cancel()), false;
  attempt.page = page;
  say(key, { stage: "waiting" });
  const back = await catchRedirect(page).catch(async (failure: unknown) => {
    await cancel();
    throw failure;
  });
  attempt.page = null;
  if (back === null) return void (await cancel()), false;
  say(key, { stage: "landing" });
  putAccount(await ask<ConnectorAccount>("vault_callback", { state, url: back }));
  return true;
}

const withKey = async ({ how }: Attempt, connectorId: string, value: string) =>
  putAccount(await ask<ConnectorAccount>("connector_key_set", { connectorId, accountId: how.accountId ?? null, key: value, workspaces: how.workspaces }));

/** Adds the connector if it is not there, and signs in to it, or uses `value`. */
async function run(key: string, attempt: Attempt, value: string | null) {
  say(key, { stage: "opening" });
  let made: string | null = null;
  const fail = async (stage: "key" | "failed", problem: string | null) => {
    if (made) await undo(made);
    if (attempt.left) end(key);
    else say(key, { stage, problem });
  };
  try {
    let id = attempt.connectorId ?? listNow().connectors.find((held) => keyOfConnector(held) === key)?.id;
    if (!id) {
      const added = await ask<Connector>("connector_add", addOf(attempt.source!));
      id = made = added.id;
      putConnector(added);
    }
    if (value !== null) {
      const taken = !PRETENDS || can("connector_key_set", listNow().keeper);
      if (!taken) {
        const like = listNow().connectors.find((held) => held.id === id)!;
        if (made) await undo(made);
        putConnector(acted.connectActed(listNow().keeper, like, attempt.how.workspaces));
        return end(key);
      }
      await withKey(attempt, id, value).catch(async (failure: unknown) => fail("key", whyOf(failure)));
      if (useFlows.getState()[key]?.stage === "opening") end(key);
      return;
    }
    try {
      const came = await throughBrowser(key, attempt, id);
      if (!came && made) await undo(made);
      return end(key);
    } catch (failure) {
      if (!hasNoSignIn(String(failure))) throw failure;
      if (!can("connector_key_set", listNow().keeper)) {
        if (!PRETENDS) throw failure;
        // What happens with a key is acted out, once it is given.
        return await fail("key", null);
      }
    }
    // It may ask for nothing at all.
    try {
      await withKey(attempt, id, "");
      end(key);
    } catch (failure) {
      if (/asks for a key/.test(String(failure))) await fail("key", null);
      else throw failure;
    }
  } catch (failure) {
    await fail("failed", whyOf(failure));
  }
}

function begin(key: string, start: Pick<Attempt, "how" | "source" | "connectorId">) {
  if (isLive(useFlows.getState()[key])) return;
  const attempt: Attempt = { ...start, page: null, left: false };
  attempts.set(key, attempt);
  void run(key, attempt, null);
}

/** Connects it, or signs another account in to it. */
export const connect = (source: Source, how: Pick<How, "workspaces" | "loginHint">) => begin(keyOfSource(source), { how, source, connectorId: null });

export const signInAgain = ({ id, connectorId, workspaces }: ConnectorAccount) => begin(flowOfAccount(id), { how: { workspaces, accountId: id }, source: null, connectorId });

/** Goes on with a key. It is not kept here: if it is not taken, it is asked for again. */
export function giveKey(key: string, value: string) {
  const attempt = attempts.get(key);
  if (attempt && useFlows.getState()[key]?.stage === "key") void run(key, attempt, value);
}

/** Tries what failed once more, as it was asked for. */
export function tryAgain(key: string) {
  const attempt = attempts.get(key);
  if (attempt) begin(key, attempt);
}

/** Gives it up, or lets go of why it failed. */
export function leave(key: string) {
  const attempt = attempts.get(key);
  if (!attempt || !isLive(useFlows.getState()[key])) return end(key);
  attempt.left = true;
  if (attempt.page) giveUpSignIn(attempt.page.state);
}

/** The person closed the page, or can't find it. */
export function openPageAgain(key: string) {
  const page = attempts.get(key)?.page;
  if (page) void openUrl(page.authUrl);
}
