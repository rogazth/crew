import { create } from "zustand";
import type { Face } from "../lib/botFace";
import { failureText } from "../lib/failure";
import { tidy } from "../lib/memory";
import { changeBot } from "./botEdit";
import { faceNow, giveFace } from "./faces";
import { toField } from "./fieldFocus";
import { keepThroughReload } from "./keepThroughReload";
import type { RoutineForm } from "./routines";
import { useSessions } from "./sessions";
import { NEW, typedOver, typedSince, type Edit } from "./subviews";
import { openTab, sessionTab } from "./tabs";
import { showToast } from "./toasts";

/** What is being written over something a bot remembers, or as something new (null). `was`: what it began as. */
export type Writing = { id: string | null; was: string; text: string };

export type Profile = {
  workspaceId: string;
  sessionId: string;
  /** All of it, what it remembers, or what it does by itself. */
  at: "all" | "memory" | "routines";
  /** Which of those was just come back from: the keys go to what opens it. */
  back: "memory" | "routines" | null;
  /** Its face is being made. */
  facing: boolean;
  /** The face it had as these were opened, once it has another. */
  was: Face | null;
  query: string;
  writing: Writing | null;
  /** The routine that is open, or one that is not made yet (NEW), what is typed over it, and the one that was just come back from. */
  routine: string | null;
  edit: Edit<RoutineForm> | null;
  from: string | null;
  /** What is typed over its name, and why it could not be that. Null: nothing is. */
  name: string | null;
  problem: string | null;
  /** Where the person was going, asked whether to let go of what is typed. */
  asking: (() => void) | null;
};

const START = { at: "all", back: null, facing: false, was: null, query: "", writing: null, routine: null, edit: null, from: null, name: null, problem: null, asking: null } as const;

/** The bot whose settings are open, over the window. A reload stays in them. */
export const useBotOpen = create<{ open: Profile | null }>()(() => ({ open: null }));
const get = () => useBotOpen.getState().open;

export const changeProfile = (change: Partial<Omit<Profile, "workspaceId" | "sessionId">>) => useBotOpen.setState(({ open }) => ({ open: open && { ...open, ...change } }));

keepThroughReload("profile", get, (kept: Profile) => useBotOpen.setState({ open: { ...START, ...kept, asking: null } }));

let went = false;
/** Whether they closed for somewhere else, which has the keys then. */
export const wentFromProfile = () => went;

export function openProfile(workspaceId: string, sessionId: string) {
  went = false;
  useBotOpen.setState({ open: { workspaceId, sessionId, ...START } });
}

const isTyped = ({ writing, edit, name }: Profile) => name !== null || edit !== null || (writing !== null && tidy(writing.text) !== tidy(writing.was));

/** Goes on, once there is nothing typed to lose. */
function leaving(go: () => void) {
  const open = get();
  if (open && isTyped(open)) return changeProfile({ asking: go });
  changeProfile({ writing: null });
  go();
}
export const stayInProfile = () => changeProfile({ asking: null });
export function discardInProfile() {
  const go = get()?.asking;
  changeProfile({ writing: null, edit: null, name: null, problem: null, asking: null });
  go?.();
}

export const shutProfile = () => useBotOpen.setState({ open: null });
export const closeProfile = () => leaving(shutProfile);
/** To somewhere else of the window. */
export const goFromProfile = (go: () => void) =>
  leaving(() => {
    went = true;
    shutProfile();
    go();
  });

export const goToMemory = () => leaving(() => changeProfile({ at: "memory" }));
export const leaveMemory = () => leaving(() => changeProfile({ at: "all", back: "memory", query: "" }));
export const write = (writing: Writing | null) => leaving(() => changeProfile({ writing }));

export const goToRoutines = () => leaving(() => changeProfile({ at: "routines", from: null }));
export const leaveRoutines = () => leaving(() => changeProfile({ at: "all", back: "routines", routine: null, from: null }));
export const goToRoutine = (id: string) => leaving(() => changeProfile({ routine: id }));
export const leaveRoutine = () => leaving(() => changeProfile({ routine: null, from: get()?.routine ?? null }));
/** What is typed over the routine that is open is let go of, once that is said. */
export const undoRoutine = () => leaving(() => {});
export function typeRoutine(base: RoutineForm, typed: Partial<RoutineForm>) {
  const open = get();
  if (open) changeProfile({ edit: typedOver(open.edit, base, typed) });
}
/** What was typed is saved as `id`: a new one is that one now, unless it was left meanwhile. */
export function savedRoutine(id: string, saved: RoutineForm) {
  const open = get();
  if (!open || (open.routine !== id && (open.routine !== NEW || open.edit === null))) return;
  const edit = typedSince(open.edit, saved);
  changeProfile({ routine: id, edit, ...(!edit && { asking: null }) });
}
/** The routine that is open is no more. */
export const dropRoutine = () => changeProfile({ routine: null, edit: null, asking: null });

/** One step back in them, and out of them from the first. */
export function stepBack() {
  const { at, routine } = get() ?? START;
  if (at === "memory") leaveMemory();
  else if (at === "all") closeProfile();
  else if (routine === null) leaveRoutines();
  else leaveRoutine();
}

/** Gives it a face at once. The one it had is there to go back to while its settings are open. */
export function changeFace(face: Face) {
  const open = get();
  if (!open) return;
  changeProfile({ was: open.was ?? faceNow(open.sessionId) });
  giveFace(open.sessionId, face);
}

export function typeOver(text: string) {
  const writing = get()?.writing;
  if (writing) changeProfile({ writing: { ...writing, text } });
}

/** Its name as it is typed, once it is left. One it can't have stays in the field. */
export async function saveName(taken: boolean) {
  const open = get();
  if (!open || open.name === null || taken) return;
  const { sessionId, name } = open;
  const next = name.trim();
  changeProfile({ name: null, problem: null });
  if (!next || next === useSessions.getState().rows[sessionId]?.name) return;
  try {
    await changeBot(sessionId, { name: next });
  } catch (failure) {
    const problem = failureText(failure);
    const now = get();
    if (now?.sessionId === sessionId && now.name === null) changeProfile({ name: next, problem });
    else showToast({ title: "Could not change the name", text: problem, lead: { bot: sessionId }, failed: true });
  }
}

/** Goes to the bot's chat, with the keys in its field. */
export function talkTo(workspaceId: string, sessionId: string) {
  openTab(workspaceId, sessionTab(sessionId));
  toField(sessionId);
}
