import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { envsOf, isOnMachine, startOf, subscribeLinks } from "../lib/client/registry";
import { newPlan, planProblem, type Plan } from "../lib/schedule";
import { choiceOf, type Choice } from "../lib/models";
import { changeDraft as changeWords, draftOf, useDrafts } from "./drafts";
import { isNew } from "./fresh";
import { agentsOn, useAgents } from "./models";
import { firstAccess, pickWhere, readPicks } from "./picks";
import { createRoutine, leaveRoutineEdit, useRoutinesAsked } from "./routines";
import { createSessionRoutine, RUN_IN_SESSIONS, type RoutineChat, type SessionStart } from "./sessionRoutines";
import { useSessions } from "./sessions";
import { pickOn, soon } from "./startPick";
import { goBack, goInside, subviewOf, useSubviews } from "./subviews";
import { openPlace, type TabSide } from "./tabs";

/** What a routine's Chat field is on: another session each time, or the id of a bot or a session. */
export const NEW_EACH = "new";

export type RoutineSaid = {
  name: string;
  prompt: string;
  plan: Plan;
  chat: string;
  /** What another session each time is made with. */
  start: SessionStart;
};

/** A routine that is not made yet, as its dialog has it. */
export type RoutineDraft = {
  id: string;
  workspaceId: string;
  /** As it opened: with nothing changed there is nothing to ask about. */
  was: RoutineSaid;
  now: RoutineSaid;
  /** Nobody picked what it starts with. */
  guess: boolean;
  /** Whoever asked for it from a chat or a profile stays there. */
  stays: boolean;
  /** The chat its instructions were written in. */
  from: string | null;
};

type NewRoutine = { draft: RoutineDraft | null; making: boolean; asking: boolean };
const SHUT: NewRoutine = { draft: null, making: false, asking: false };

/** Its dialog is open still after a reload, with what was typed, and not once Crew is opened again. */
export const useNewRoutine = create<NewRoutine>()(
  persist((): NewRoutine => SHUT, { name: "crew:new-routine", storage: createJSONStorage(() => sessionStorage), partialize: ({ draft }) => ({ draft }) }),
);
const { getState: get, setState: set } = useNewRoutine;

/** What a new session in a workspace starts with. */
export function startOfNew(workspaceId: string): SessionStart {
  const { env } = startOf(workspaceId);
  const { installed } = agentsOn(useAgents.getState(), env);
  return { envId: env, worktree: null, choice: { ...(pickWhere(installed) ?? pickWhere(null)!), autonomy: firstAccess() } };
}

/** Where one starts: in a session of its own. Where only bots run them, with the first of these. */
const usualChat = (workspaceId: string): string => (RUN_IN_SESSIONS ? NEW_EACH : (useSessions.getState().lists[workspaceId]?.bots[0] ?? ""));

/** Whether one can be made in a workspace now, and for a chat. */
export const canMakeRoutine = (workspaceId: string): boolean => RUN_IN_SESSIONS || usualChat(workspaceId) !== "";
export const canRepeat = (sessionId: string): boolean => RUN_IN_SESSIONS || isBot(sessionId);

type Begin = { said?: Partial<RoutineSaid>; stays?: boolean; from?: string };

/** Opens the dialog a routine is made in. */
export function newRoutine(workspaceId: string, { said, stays = false, from }: Begin = {}) {
  went = false;
  const now = { name: "", prompt: "", plan: newPlan(), chat: usualChat(workspaceId), start: startOfNew(workspaceId), ...said };
  set({ ...SHUT, draft: { id: `new ${crypto.randomUUID()}`, workspaceId, was: now, now, guess: true, stays, from: from ?? null } });
}

/** One that goes on with a chat. What is written there and not sent is what it is to do. */
export function newRoutineIn(sessionId: string) {
  const row = useSessions.getState().rows[sessionId];
  if (!row) return;
  const { text } = draftOf(useDrafts.getState(), sessionId);
  // There is nothing to go on with where nothing was said: it is what a new one would start with.
  const said = isNew(row) ? { start: { ...startOfNew(row.workspaceId), worktree: row.worktree, choice: choiceOf(row) } } : { chat: sessionId };
  newRoutine(row.workspaceId, { said: { ...said, prompt: text.trim() }, stays: true, from: sessionId });
}

export function changeRoutine(change: Partial<RoutineSaid>) {
  const { draft, making } = get();
  if (draft && !making) set({ draft: { ...draft, now: { ...draft.now, ...change }, ...(change.start && { guess: false }) }, asking: false });
}

/** The machine a new session is made on. The one it was put on may not have the workspace any more. */
const machineFor = (workspaceId: string, envId: string): string => (envsOf(workspaceId).includes(envId) && isOnMachine(workspaceId, envId) ? envId : startOf(workspaceId).env);
export const useMachineFor = (workspaceId: string, envId: string): string => useSyncExternalStore(subscribeLinks, () => machineFor(workspaceId, envId));

/** What it runs with is what a new session starts with there, or what was picked if that machine has it. */
export async function fitRoutine() {
  await soon(readPicks());
  const { draft } = get();
  if (!draft) return;
  const { id, guess, now, workspaceId } = draft;
  const envId = machineFor(workspaceId, now.start.envId);
  const pick = await pickOn(envId, guess ? undefined : now.start.choice);
  const held = get().draft;
  if (!pick || held?.id !== id || held.now.start !== now.start) return;
  const choice: Choice = { ...now.start.choice, ...pick, ...(guess && { autonomy: firstAccess() }) };
  const start = { ...now.start, envId, choice };
  if (JSON.stringify(start) === JSON.stringify(now.start)) return;
  set({ draft: { ...held, now: { ...held.now, start }, ...(guess && { was: { ...held.was, start } }) } });
}

/** Everything it needs is there. */
export const isSaid = ({ name, prompt, chat, plan }: RoutineSaid): boolean => Boolean(name.trim() && prompt.trim() && chat) && planProblem(plan) === null;

export const isBot = (id: string): boolean => useSessions.getState().rows[id]?.kind === "bot";

/** The chat of one no bot runs, as it is kept. */
export function chatOfSaid({ chat, start }: RoutineSaid): RoutineChat {
  if (chat === NEW_EACH) return { kind: "new", ...start };
  const row = useSessions.getState().rows[chat];
  return { kind: "session", sessionId: chat, name: row?.name ?? "", provider: row?.provider ?? "" };
}

/** The person's way out. With something changed it asks first. */
export function leaveNewRoutine() {
  const { draft } = get();
  if (draft && JSON.stringify(draft.was) !== JSON.stringify(draft.now)) set({ asking: true });
  else discardNewRoutine();
}
export const stayInNewRoutine = () => set({ asking: false });
export function discardNewRoutine() {
  const { draft } = get();
  if (draft) leaveRoutineEdit(draft.id);
  set(SHUT);
}

let went = false;
/** Whether its dialog closed for the page of the one that was made. */
export const wentToRoutine = () => went;

/** Opens one in its own place. What was typed there and not saved is asked about first. */
export function openRoutine(workspaceId: string, id: string, side?: TabSide) {
  if (subviewOf(useSubviews.getState(), workspaceId, "routines").edit) goBack(workspaceId, "routines");
  else goInside(workspaceId, "routines", id);
  openPlace(workspaceId, "routines", side);
}

/** Makes it, and goes to its page unless whoever asked for it stays where they are. */
export async function makeRoutine() {
  const { draft, making } = get();
  if (!draft || making || !isSaid(draft.now)) return;
  const { workspaceId, now, stays, from, was } = draft;
  set({ making: true, asking: false });
  const { name, prompt, plan, chat } = now;
  const id = isBot(chat) ? await createRoutine(workspaceId, draft.id, { name, prompt, plan, bot: chat }) : createSessionRoutine(workspaceId, { name, prompt, plan, chat: chatOfSaid(now) });
  // Let go of meanwhile, it is on the list all the same.
  if (get().draft?.id !== draft.id) return;
  if (!id) return set({ making: false });
  // Its words were moved here, not copied.
  if (from && was.prompt && draftOf(useDrafts.getState(), from).text.trim() === was.prompt) changeWords(from, () => ({ text: "", named: [] }));
  went = !stays;
  set(SHUT);
  if (!stays) openRoutine(workspaceId, id);
}

/** Why it could not be made. */
export const useNotMadeRoutine = (id: string): string | null => useRoutinesAsked((state) => state.problems[id] ?? null);
