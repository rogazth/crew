import { create } from "zustand";
import { PRETENDS } from "../lib/pretend";
import { useKeeper, useMachinesSeen } from "./machineList";

/** Central, on its way from one of the person's machines to another. */
export type Move = {
  from: string;
  to: string;
  state: "going" | "stuck" | "done";
  /** How many of its parts are over. */
  over: number;
  /** Where the phone opens from then on, if there is one. */
  phone: string | null;
};

type Central = {
  move: Move | null;
  /** Who it went to; null while it is where it was found. */
  now: string | null;
  /** Null in a release: there it is not moved from here. */
  acts: { /** `on`: whether the one it leaves is. */ begin(from: string, to: { id: string; name: string }, on: boolean): void; again(): void; /** What it came to was seen. */ end(): void } | null;
};
export const useCentralMove = create<Central>()(() => ({ move: null, now: null, acts: null }));

if (PRETENDS) void import("./centralMove.pretend").then(({ begins }) => begins());

/** The one that is Central, as Machines shows it; null until it is known. */
export function useCentral(): string | null {
  const now = useCentralMove((state) => state.now);
  const keeper = useKeeper();
  return now ?? keeper;
}

/** Whether a machine is the one, where there is another it could be. */
export function useIsCentral(envId: string): boolean {
  const several = useMachinesSeen().length > 1;
  return useCentral() === envId && several;
}
