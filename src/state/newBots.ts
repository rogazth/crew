import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "./persist";
import { client } from "../lib/client";
import { envsOf, isOnMachine, linkOf, newIdOf, placeSession, reconnect, startOf, subscribeLinks } from "../lib/client/registry";
import { isOff } from "../lib/envText";
import { failureText } from "../lib/failure";
import type { Choice } from "../lib/models";
import { dealAgain, dealHand, isTaken } from "../lib/newBot";
import type { Session } from "../lib/types";
import { sayArriving, type Left } from "./arriving";
import { giveFace } from "./faces";
import { toField } from "./fieldFocus";
import { machineName } from "./machines";
import { agentProblem, agentProblemNow, agentsOn, useAgents } from "./models";
import { firstAccess, pickWhere, readPicks } from "./picks";
import { dropSession, putSession, relist, useSessions } from "./sessions";
import { pickOn, soon } from "./startPick";
import { closeTab, holdClosing, newBotTab, openTab, selectTab, sessionTab, sideOf, sidesOf, useTabs, type CloseAct, type Tab, type TabSide } from "./tabs";
import { swapTabs } from "./tabSwap";
import { openAhead } from "./transcripts";
import { awaitOne } from "./unsaid";

/** A bot that is not made yet, as its page has it. */
export type BotDraft = {
  /** Which one: a workspace has one at a time, and another after it. */
  id: string;
  /** What its face is drawn from, and the others there are to choose. */
  face: string;
  hand: string[];
  name: string;
  /** Its name was said: what it does is asked too. */
  further?: boolean;
  /** What it does. */
  does: string;
  choice: Choice;
  /** Nobody picked that: it is what a new one starts with. */
  guess: boolean;
  /** The machine it was put on. Null: where the workspace starts what is new. */
  envId: string | null;
};

/** By workspace. One is here for as long as its tab is. Kept in this window, as its tabs are. */
export const useNewBots = create<Record<string, BotDraft>>()(persist(() => ({}), { name: "crew:new-bots", version: 1 }));

type Standing = {
  making: boolean;
  /** Why it could not be made. */
  problem: string | null;
  /** Whether to let go of what is typed is being asked. */
  asking: boolean;
};

const STILL: Standing = { making: false, problem: null, asking: false };
const useStandings = create<Record<string, Standing>>()(() => ({}));
const standingOf = (state: Record<string, Standing>, workspaceId: string) => state[workspaceId] ?? STILL;
export const useStanding = (workspaceId: string): Standing => useStandings((state) => standingOf(state, workspaceId));
const stand = (workspaceId: string, to: Partial<Standing>) => useStandings.setState((state) => ({ [workspaceId]: { ...standingOf(state, workspaceId), ...to } }));

const { key: KEY } = newBotTab();
const draftNow = (workspaceId: string): BotDraft | undefined => useNewBots.getState()[workspaceId];
const sideNow = (workspaceId: string) => sideOf(sidesOf(useTabs.getState(), workspaceId), KEY);

/** The machine it is made on. The one it was put on may not have the workspace any more. */
const machineOf = (workspaceId: string, { envId }: Pick<BotDraft, "envId">): string =>
  envId !== null && envsOf(workspaceId).includes(envId) && isOnMachine(workspaceId, envId) ? envId : startOf(workspaceId).env;

export const useMachineOf = (workspaceId: string, draft: BotDraft): string => useSyncExternalStore(subscribeLinks, () => machineOf(workspaceId, draft));

/** Why it could not be made there now, before one tries. */
export function useUnable(envId: string, provider: string): string | null {
  const off = useSyncExternalStore(subscribeLinks, () => offNow(envId));
  const unable = useAgents((state) => agentProblem(state, envId, provider));
  return off ?? unable;
}

function offNow(envId: string): string | null {
  const link = linkOf(envId);
  return link && isOff(link) ? `${machineName(envId)} is off` : null;
}

function begin(workspaceId: string): BotDraft {
  const { installed } = agentsOn(useAgents.getState(), startOf(workspaceId).env);
  const choice = { ...(pickWhere(installed) ?? pickWhere(null)!), autonomy: firstAccess() };
  return { id: crypto.randomUUID(), ...dealHand(), name: "", does: "", choice, guess: true, envId: null };
}

/** Opens the page a bot is made in, or goes to it, with the keys in its first field. */
export function newBot(workspaceId: string, side?: TabSide) {
  openTab(workspaceId, newBotTab(), side);
  toField(draftNow(workspaceId)!.id);
}

export function changeDraft(workspaceId: string, change: Partial<Omit<BotDraft, "id">>) {
  const draft = draftNow(workspaceId);
  if (!draft || standingOf(useStandings.getState(), workspaceId).making) return;
  useNewBots.setState({ [workspaceId]: { ...draft, ...change } });
  stand(workspaceId, { problem: null, asking: false });
}

export const goFurther = (workspaceId: string) => changeDraft(workspaceId, { further: true });

export function dealFaces(workspaceId: string) {
  const draft = draftNow(workspaceId);
  if (draft) changeDraft(workspaceId, { hand: dealAgain(draft.hand, draft.face) });
}

export const chooseFor = (workspaceId: string, change: (choice: Choice) => Choice) => {
  const draft = draftNow(workspaceId);
  if (draft) changeDraft(workspaceId, { choice: change(draft.choice), guess: false });
};

/** What it runs with is what a new one starts with there, or what was picked if that machine has it. */
export async function fitDraft(workspaceId: string) {
  await soon(readPicks());
  const draft = draftNow(workspaceId);
  if (!draft) return;
  const { id, choice, guess } = draft;
  const pick = await pickOn(machineOf(workspaceId, draft), guess ? undefined : choice);
  const now = draftNow(workspaceId);
  // None is there: it is said if one tries. Picked meanwhile, it is that.
  if (!pick || now?.id !== id || now.choice !== choice) return;
  const fits = { ...choice, ...pick, ...(guess && { autonomy: firstAccess() }) };
  if (JSON.stringify(fits) !== JSON.stringify(choice)) useNewBots.setState({ [workspaceId]: { ...now, choice: fits } });
}

const isTyped = ({ name, does }: BotDraft) => name.trim() !== "" || does.trim() !== "";

/** Goes, as any tab that is closed: with something typed, it asks first. */
export function leaveNewBot(workspaceId: string) {
  const side = sideNow(workspaceId);
  if (side) closeTab(workspaceId, side, KEY);
}
export const stayInNewBot = (workspaceId: string) => stand(workspaceId, { asking: false });

/** The names that are taken. The bots of a machine that is off are the ones it had. */
export const useBotNames = (workspaceId: string): string => useSessions((state) => namesOf(state, workspaceId).join("\n"));
const namesOf = ({ lists, rows }: ReturnType<typeof useSessions.getState>, workspaceId: string) => (lists[workspaceId]?.bots ?? []).flatMap((id) => rows[id]?.name ?? []);

/** Settles once whether to let go of it is not being asked: nothing takes the place of a question. */
const answered = (asking: () => boolean) =>
  new Promise<void>((done) => {
    if (!asking()) return done();
    const stop = useStandings.subscribe(() => {
      if (asking()) return;
      stop();
      done();
    });
  });

/** How long its chat is waited for before it shows. */
const CHAT_MS = 800;

/** Makes it, and its chat takes the place of its page. `leave`: what its page leaves to it by then, if it is on screen. */
export async function createBot(workspaceId: string, leave: () => Left | null) {
  const asked = draftNow(workspaceId);
  if (!asked || !asked.name.trim() || standingOf(useStandings.getState(), workspaceId).making) return;
  if (isTaken(asked.name, namesOf(useSessions.getState(), workspaceId))) return;
  stand(workspaceId, { making: true, problem: null, asking: false });
  const envId = machineOf(workspaceId, asked);
  const name = asked.name.trim();
  /** Where its page is now: the workspace may go by another id by then. Undefined once it was let go of. */
  const page = () => Object.keys(useNewBots.getState()).find((id) => draftNow(id)!.id === asked.id);
  const link = linkOf(envId);
  if (link && link.status !== "online") reconnect(link.id);
  const listed = awaitOne(workspaceId, envId, name);
  try {
    await fitDraft(workspaceId);
    const { provider, model, effort, serviceTier, autonomy } = (draftNow(workspaceId) ?? asked).choice;
    if (agentsOn(useAgents.getState(), envId).installed?.length === 0) throw new Error(`No agent is installed on ${machineName(envId)}`);
    const unable = await soon(agentProblemNow(envId, provider));
    if (typeof unable === "string") throw new Error(unable);
    if (!page()) return;
    const spec = { workspaceId, kind: "bot", name, provider, model, description: asked.does.trim(), autonomy, ...(effort && { effort }), ...(serviceTier && { serviceTier }), greet: { locale: navigator.language } };
    const row = await client.request<Session>("session_create", spec, envId);
    placeSession(row.id, envId);
    giveFace(row.id, { seed: asked.face });
    putSession(row, envId);
    const close = await openAhead(row.id, CHAT_MS);
    await answered(() => {
      const at = page();
      return at !== undefined && standingOf(useStandings.getState(), at).asking;
    });
    const at = page();
    if (at) {
      sayArriving(row.id, leave());
      toField(row.id);
      swapTabs(KEY, sessionTab(row.id), at);
    } else {
      // Let go of as it was being made.
      dropSession(row.id);
      void client.request("session_delete", { id: row.id }, envId).catch(() => {});
    }
    // Its page holds it by then.
    setTimeout(close);
  } catch (failure) {
    const at = page();
    if (at) {
      stand(at, { problem: offNow(envId) ?? failureText(failure) });
      // What it runs with, which may be why, is there to be changed.
      useNewBots.setState({ [at]: { ...draftNow(at)!, further: true } });
    }
  } finally {
    listed();
    relist([workspaceId]);
    const at = page();
    if (at) stand(at, { making: false });
  }
}

/** With something typed, its page asks before it goes. Closed again while it asks, it goes. */
function hold(workspaceId: string, side: TabSide, tab: Tab, { answers }: CloseAct): boolean {
  const draft = tab.kind === "new-bot" && draftNow(workspaceId);
  if (!draft || !isTyped(draft) || (answers && standingOf(useStandings.getState(), workspaceId).asking)) return false;
  stand(workspaceId, { asking: true });
  selectTab(workspaceId, side, tab.key);
  return true;
}

/** There is a draft for each tab, and none without it, whichever way a tab comes or goes. */
function follow() {
  const drafts = useNewBots.getState();
  const open = Object.keys(useTabs.getState().strips).filter(sideNow);
  if (open.length === Object.keys(drafts).length && open.every((id) => id in drafts)) return;
  // Two workspaces that are one now: what was typed goes with its tab.
  const from = (id: string) => Object.keys(drafts).find((old) => newIdOf(old) === id);
  const next = Object.fromEntries(open.map((id) => [id, drafts[id] ?? drafts[from(id) ?? ""] ?? begin(id)]));
  useNewBots.setState(next, true);
  useStandings.setState((held) => Object.fromEntries(open.flatMap((id) => (id in drafts && held[id] ? [[id, held[id]]] : []))), true);
}

export function startNewBots() {
  holdClosing(hold);
  follow();
  useTabs.subscribe(({ strips }, before) => {
    if (strips !== before.strips) follow();
  });
}
