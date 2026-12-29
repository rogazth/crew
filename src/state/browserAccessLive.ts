import type { AgentLeave, LeaveAsk, LeaveNo } from "../lib/browser/bridge";
import { aliasOfHost, onMachine } from "../lib/browser/machines";
import { siteOf } from "../lib/browser/site";
import { spaceOfHost } from "../lib/browser/space";
import { client } from "../lib/client";
import { LOCAL } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { browserHost } from "../lib/host";
import type { BrowserAccess, BrowserAccessRequest, UserWrote } from "../lib/protocol";
import { useAccess, type AccessAnswer, type AccessAsk, type AccessEnd } from "./browserAccess";
import { aliasOf } from "./browserMachines";
import { hearNos, hearWrote, isRefused, refuse } from "./browserNos";
import { usePages } from "./browserPages";
import { onKin, withHead } from "./chatsOf";
import { machineFeed } from "./machineFeed";
import { onSessionsGone, setAsking, useSessions, watchSessions } from "./sessions";
import { chatOf } from "./transcripts";

/** Answers on their way, or given: who asked may still say so for a moment. */
const answered = new Map<string, AccessAnswer>();
/** A session main asks about has this long to turn up here: one that is nobody's is refused. */
const WHO_MS = 8000;

let ofCrewds: readonly AccessAsk[] = [];
let ofMain: readonly AccessAsk[] = [];

function end(ask: AccessAsk, said: AccessEnd["said"]) {
  const { chats } = ask;
  const after = Object.fromEntries(chats.flatMap((id) => (chatOf(id).rows.length > 0 ? [[id, chatOf(id).rows.at(-1)!]] : [])));
  const ended: AccessEnd = { ask, said, at: Date.now(), after };
  useAccess.setState(({ ends }) => ({ ends: { ...ends, ...Object.fromEntries(chats.map((id) => [id, [...(ends[id] ?? []), ended]])) } }));
}

/** Whether an address says of itself that it is on this computer or its network, for an agent that is not. Main looks it up as well. */
function isNear(envId: string, url: string): boolean {
  if (envId === LOCAL || !URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  const alias = aliasOfHost(hostname);
  return !(alias && alias === aliasOf(envId)) && !["web", null].includes(spaceOfHost(hostname));
}

/** What a crewd asks, with what this window knows of it: a tab of the person's is what it is here, whatever is said of it. */
function fromCrewd(envId: string, { id, sessionId, sessionName, workspaceId, tab, title, url, signsIn, createdAt, askedIn }: BrowserAccessRequest & { askedIn?: string }): AccessAsk {
  const page = tab === undefined ? undefined : usePages.getState()[tab.slice(tab.indexOf(":") + 1)];
  const at = page?.url ?? onMachine(url, aliasOf(envId) ?? null);
  return withHead({ id, by: "crewd", envId, sessionId, sessionName, workspaceId, tab: tab ?? null, title: page?.title ?? title, url: at, site: siteOf(at) ?? at, why: "site", near: isNear(envId, at), signsIn: signsIn === true, createdAt, askedIn, chats: [] });
}

function settle() {
  const said = [...ofCrewds, ...ofMain];
  const live = new Set(said.map(({ id }) => id));
  for (const id of answered.keys()) if (!live.has(id)) answered.delete(id);
  for (const { id, envId } of ofCrewds.filter((ask) => !answered.has(ask.id) && isRefused(ask))) {
    answered.set(id, "deny");
    client.request("browser_access_answer", { requestId: id, allow: false }, envId).catch(() => answered.delete(id));
  }
  const asks = said.filter(({ id }) => !answered.has(id)).sort((a, b) => a.createdAt - b.createdAt);
  for (const ask of useAccess.getState().asks) if (!live.has(ask.id)) end(ask, "gone");
  show(asks);
}

function show(asks: readonly AccessAsk[]) {
  useAccess.setState(({ problems }) => ({ asks, problems: Object.fromEntries(Object.entries(problems).filter(([id]) => asks.some((ask) => ask.id === id))) }));
  // Each chat it is shown in waits for the person.
  setAsking(new Set(asks.map(({ sessionId }) => sessionId)));
}

/** What main asks and what it has written down, each time either changes. */
export function hearLeave(asks: readonly LeaveAsk[], nos: readonly LeaveNo[], leaves: readonly AgentLeave[]) {
  hearNos(nos);
  const held = new Map(ofMain.map((ask) => [ask.id, ask]));
  ofMain = asks.map(({ machine, ...ask }) => held.get(ask.id) ?? withHead({ ...ask, by: "main", envId: machine, chats: [] }));
  for (const { id, sessionId, workspaceId } of ofMain) {
    if (held.has(id) || useSessions.getState().rows[sessionId]) continue;
    // Its workspace may not have been looked at yet.
    watchSessions(workspaceId);
    setTimeout(() => useSessions.getState().rows[sessionId] || void browserHost()?.answerLeave?.(id, "unknown"), WHO_MS);
  }
  useAccess.setState({ leaves: Object.fromEntries(leaves.map((leave) => [leave.sessionId, leave])) });
  settle();
}

const NOT_HEARD = "That did not get through. Press it again.";
const GONE = /no longer waiting/i;

/** The yes is main's, which keeps it and holds every call to it. A crewd that asked hears it after. */
async function give(ask: AccessAsk, answer: AccessAnswer) {
  const host = browserHost()!;
  if (ask.by === "main") {
    // Refused, it may only be that nobody asks any more.
    if (!(await host.answerLeave?.(ask.id, answer))) throw new Error(ofMain.some(({ id }) => id === ask.id) ? NOT_HEARD : "no longer waiting");
    return;
  }
  const { envId, sessionId, workspaceId, url, tab, signsIn } = ask;
  if (answer === "deny") await refuse(ask);
  if (answer !== "deny" && !(await host.allow?.({ machine: envId, sessionId, workspaceId, url, tab, signsIn, any: answer === "any" }))) throw new Error(NOT_HEARD);
  try {
    await client.request("browser_access_answer", { requestId: ask.id, allow: answer !== "deny" }, envId);
  } catch (failure) {
    // It never heard of it, so it is not left with leave it did not take.
    if (answer !== "deny") void host.forgetLeave?.(envId, sessionId);
    throw failure;
  }
}

/** One that does not get there is asked again, and says why. */
export async function answerAccess(ask: AccessAsk, answer: AccessAnswer) {
  if (answered.has(ask.id)) return;
  answered.set(ask.id, answer);
  show(useAccess.getState().asks.filter(({ id }) => id !== ask.id));
  end(ask, answer);
  try {
    await give(ask, answer);
  } catch (failure) {
    answered.delete(ask.id);
    const text = failureText(failure);
    // Its turn ended first, or another window answered.
    const gone = GONE.test(text);
    useAccess.setState(({ ends }) => ({
      ends: Object.fromEntries(Object.entries(ends).map(([id, all]) => [id, all.flatMap((one) => (one.ask.id !== ask.id ? [one] : gone ? [{ ...one, said: "gone" as const }] : []))])),
    }));
    if (gone) return;
    show([ask, ...useAccess.getState().asks]);
    useAccess.setState(({ problems }) => ({ problems: { ...problems, [ask.id]: text } }));
  }
}

export function startAccess() {
  machineFeed<BrowserAccess>("browser-access", "browser_access_list", (byMachine) => {
    // One that an older crewd put to the session that started the asking one is that session's to answer there. Here main asks.
    ofCrewds = [...byMachine].flatMap(([envId, { requests }]) => requests.flatMap((request) => (request.parentId ? [] : [ofCrewds.find(({ id }) => id === request.id) ?? fromCrewd(envId, request)])));
    settle();
  });
  client.on("user-wrote", (payload, envId) => hearWrote(payload as UserWrote, envId));
  onKin(() => {
    const now = (asks: readonly AccessAsk[]) => asks.map(withHead);
    [ofCrewds, ofMain] = [now(ofCrewds), now(ofMain)];
    const { asks } = useAccess.getState();
    const next = now(asks);
    if (next.some((ask, at) => ask !== asks[at])) useAccess.setState({ asks: next });
  });
  onSessionsGone((ids) => {
    for (const { machine, sessionId } of Object.values(useAccess.getState().leaves)) if (ids.has(sessionId)) void browserHost()?.forgetLeave?.(machine, sessionId);
  });
}
