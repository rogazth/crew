import { envOfSession } from "../lib/client/registry";
import type { Choice } from "../lib/models";
import { PRETENDS } from "../lib/pretend";
import type { RoutineRun } from "../lib/routines";
import type { Plan } from "../lib/schedule";
import * as acted from "./sessionRoutines.pretend";

/** What a new session is made with, each time. */
export type SessionStart = { envId: string; worktree: string | null; choice: Choice };

/** `new`: a session of its own each time. `session`: one there is, which goes on. What it was called, and who ran it, are for when it is gone. */
export type RoutineChat = ({ kind: "new" } & SessionStart) | { kind: "session"; sessionId: string; name: string; provider: string };

/** A routine no bot runs. */
export type SessionRoutine = {
  id: string;
  workspaceId: string;
  name: string;
  prompt: string;
  schedule: string;
  enabled: boolean;
  nextRunAt: number | null;
  lastRunAt?: number;
  chat: RoutineChat;
  /** The last one first. */
  runs: RoutineRun[];
};

export type SessionRoutineSaid = { name: string; prompt: string; plan: Plan; chat: RoutineChat };

/** crewd runs a routine only for a bot. Where nothing is acted out there are no others, and none is offered. */
export const RUN_IN_SESSIONS = PRETENDS;
const NONE: string[] = [];
const NO_ROUTINES: SessionRoutine[] = [];

const nothing = async () => false;

/** Those of a workspace. */
export const useSessionRoutineIds: (workspaceId: string) => string[] = PRETENDS ? acted.useIds : () => NONE;
export const useSessionRoutine: (id: string) => SessionRoutine | undefined = PRETENDS ? acted.useOne : () => undefined;
export const useHasSessionRoutine: (workspaceId: string, id: string | null) => boolean = PRETENDS ? acted.useHas : () => false;
/** Those that go on with a session. */
export const useRoutinesOfSession: (sessionId: string) => SessionRoutine[] = PRETENDS ? acted.useOfSession : () => NO_ROUTINES;
/** Its session was deleted: it has nowhere to run. */
export const useIsGone: (id: string) => boolean = PRETENDS ? acted.useIsGone : () => false;

export const sessionRoutineOf = (id: string): SessionRoutine | undefined => (PRETENDS ? acted.oneOf(id) : undefined);
/** Its id. */
export const createSessionRoutine = (workspaceId: string, said: SessionRoutineSaid): string | null => (PRETENDS ? acted.create(workspaceId, said) : null);
export const saveSessionRoutine: (id: string, said: SessionRoutineSaid) => void = PRETENDS ? acted.save : nothing;
export const turnSessionRoutine: (id: string, enabled: boolean) => Promise<boolean> = PRETENDS ? acted.turn : nothing;
export const runSessionRoutine: (id: string) => void = PRETENDS ? acted.run : nothing;
export const deleteSessionRoutine: (id: string) => Promise<unknown> = PRETENDS ? acted.remove : nothing;

/** The machine it runs on. */
export const machineOf = ({ chat }: SessionRoutine): string => (chat.kind === "new" ? chat.envId : envOfSession(chat.sessionId));

if (PRETENDS) acted.start();
