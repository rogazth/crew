import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Face } from "../lib/botFace";
import { client } from "../lib/client";
import { envsOf, isOnMachine, linkOf, newIdOf, placeSession, reconnect, startOf, subscribeLinks } from "../lib/client/registry";
import { isOff } from "../lib/envText";
import { failureText } from "../lib/failure";
import type { Choice } from "../lib/models";
import { dealAgain, dealHand, isTaken } from "../lib/newBot";
import type { Session } from "../lib/types";
import { sayArriving } from "./arriving";
import { awayText } from "./away";
import { facesOf, giveFace } from "./faces";
import { toField } from "./fieldFocus";
import { machineName } from "./machines";
import { agentProblem, agentProblemNow, agentsOn, useAgents } from "./models";
import { firstAccess, pickWhere, readPicks } from "./picks";
import { dropSession, putSession, relist, useSessions } from "./sessions";
import { pickOn, soon } from "./startPick";
import { openSession } from "./tabs";
import { openAhead } from "./transcripts";
import { awaitOne } from "./unsaid";

/** A bot that is not made yet, as its dialog has it. */
export type BotDraft = {
  /** Which one: another is started after it. */
  id: string;
  workspaceId: string;
  /** Its face, among those there are to choose. */
  face: Face;
  hand: Face[];
  name: string;
  /** What it does: its instructions. */
  does: string;
  choice: Choice;
  /** Nobody picked that: it is what a new one starts with. */
  guess: boolean;
  /** The machine it was put on. Null: where the workspace starts what is new. */
  envId: string | null;
};

type NewBot = {
  /** There while its dialog is open. */
  draft: BotDraft | null;
  making: boolean;
  /** Why it could not be made. */
  problem: string | null;
};

const SHUT: NewBot = { draft: null, making: false, problem: null };

/** Its dialog is open still after a reload, with what was typed, and not once Crew is opened again. */
export const useNewBot = create<NewBot>()(
  persist((): NewBot => SHUT, { name: "crew:new-bot", version: 1, storage: createJSONStorage(() => sessionStorage), partialize: ({ draft }) => ({ draft }) }),
);
const { getState: get, setState: set } = useNewBot;

/** The machine it is made on. The one it was put on may not have the workspace any more. */
const machineOf = ({ workspaceId, envId }: Pick<BotDraft, "workspaceId" | "envId">): string =>
  envId !== null && envsOf(workspaceId).includes(envId) && isOnMachine(workspaceId, envId) ? envId : startOf(workspaceId).env;

export const useMachineOf = (draft: BotDraft): string => useSyncExternalStore(subscribeLinks, () => machineOf(draft));

/** Why it could not be made there now, before one tries. */
export function useUnable(envId: string, provider: string): string | null {
  const off = useSyncExternalStore(subscribeLinks, () => offNow(envId));
  const unable = useAgents((state) => agentProblem(state, envId, provider));
  return off ?? unable;
}

function offNow(envId: string): string | null {
  const link = linkOf(envId);
  return link && isOff(link) ? awayText(envId) : null;
}

/** The faces of a workspace's bots. */
export const facesIn = (workspaceId: string): Face[] => facesOf(useSessions.getState().lists[workspaceId]?.bots ?? []);

function begin(workspaceId: string): BotDraft {
  const { installed } = agentsOn(useAgents.getState(), startOf(workspaceId).env);
  const choice = { ...(pickWhere(installed) ?? pickWhere(null)!), autonomy: firstAccess() };
  const hand = dealHand(facesIn(workspaceId));
  return { id: crypto.randomUUID(), workspaceId, face: hand[0]!, hand, name: "", does: "", choice, guess: true, envId: null };
}

/** Opens the dialog a bot is made in. */
export function newBot(workspaceId: string) {
  went = false;
  set({ ...SHUT, draft: begin(workspaceId) });
}

export function changeDraft(change: Partial<Omit<BotDraft, "id" | "workspaceId">>) {
  const { draft, making } = get();
  if (draft && !making) set({ draft: { ...draft, ...change }, problem: null });
}

export function dealFaces() {
  const { draft } = get();
  if (draft) changeDraft({ hand: dealAgain(draft.hand, draft.face, facesIn(draft.workspaceId)) });
}

export function chooseFor(change: (choice: Choice) => Choice) {
  const { draft } = get();
  if (draft) changeDraft({ choice: change(draft.choice), guess: false });
}

/** What it runs with is what a new one starts with there, or what was picked if that machine has it. */
export async function fitDraft() {
  await soon(readPicks());
  const { draft } = get();
  if (!draft) return;
  const { id, choice, guess } = draft;
  const pick = await pickOn(machineOf(draft), guess ? undefined : choice);
  const now = get().draft;
  // None is there: it is said if one tries. Picked meanwhile, it is that.
  if (!pick || now?.id !== id || now.choice !== choice) return;
  const fits = { ...choice, ...pick, ...(guess && { autonomy: firstAccess() }) };
  if (JSON.stringify(fits) !== JSON.stringify(choice)) set({ draft: { ...now, choice: fits } });
}

/** The person's way out, which asks nothing: what is typed goes, and one that is being made is let go of. */
export const leaveNewBot = () => set(SHUT);

/** The names that are taken. The bots of a machine that is off are the ones it had. */
export const useBotNames = (workspaceId: string): string => useSessions((state) => namesOf(state, workspaceId).join("\n"));
const namesOf = ({ lists, rows }: ReturnType<typeof useSessions.getState>, workspaceId: string) => (lists[workspaceId]?.bots ?? []).flatMap((id) => rows[id]?.name ?? []);

/** How long its chat is waited for before it shows. */
const CHAT_MS = 800;

let went = false;
/** Whether its dialog closed for the chat of the one that was made. */
export const wentToBot = () => went;

/** Makes it, and goes to its chat. `face`: where its face is by then. */
export async function createBot(face: () => DOMRect | null) {
  const { draft: asked, making } = get();
  if (!asked || !asked.name.trim() || making) return;
  // Two workspaces may be one by now.
  const workspaceId = newIdOf(asked.workspaceId) ?? asked.workspaceId;
  if (isTaken(asked.name, namesOf(useSessions.getState(), workspaceId))) return;
  set({ making: true, problem: null });
  const envId = machineOf(asked);
  const name = asked.name.trim();
  /** What is typed, if it was not let go of. */
  const held = () => {
    const { draft } = get();
    return draft?.id === asked.id ? draft : null;
  };
  const link = linkOf(envId);
  if (link && link.status !== "online") reconnect(link.id);
  const listed = awaitOne(workspaceId, envId, name);
  try {
    await fitDraft();
    const { provider, model, effort, serviceTier, autonomy } = (held() ?? asked).choice;
    if (agentsOn(useAgents.getState(), envId).installed?.length === 0) throw new Error(`No agent is installed on ${machineName(envId)}`);
    const unable = await soon(agentProblemNow(envId, provider));
    if (typeof unable === "string") throw new Error(unable);
    if (!held()) return;
    const spec = { workspaceId, kind: "bot", name, provider, model, description: asked.does.trim(), autonomy, ...(effort && { effort }), ...(serviceTier && { serviceTier }), greet: { locale: navigator.language } };
    const row = await client.request<Session>("session_create", spec, envId);
    placeSession(row.id, envId);
    giveFace(row.id, asked.face);
    putSession(row, envId);
    const close = await openAhead(row.id, CHAT_MS);
    if (held()) {
      sayArriving(row.id, face());
      went = true;
      set(SHUT);
      openSession(workspaceId, row.id);
      toField(row.id);
    } else {
      // Let go of as it was being made.
      dropSession(row.id);
      void client.request("session_delete", { id: row.id }, envId).catch(() => {});
    }
    // Its page holds it by then.
    setTimeout(close);
  } catch (failure) {
    if (held()) set({ problem: offNow(envId) ?? failureText(failure) });
  } finally {
    listed();
    relist([workspaceId]);
    if (held()) set({ making: false });
  }
}
