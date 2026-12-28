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

/** The one place it is changed from, whatever opened it: `to` is who was picked for it. */
export const useCentralAsk = create<{ open: boolean; to: string | null }>()(() => ({ open: false, to: null }));

/** Asks which one it will be, with one picked already or none; or shows how the move that is under way goes. */
export function askCentral(to: string | null) {
  // What the last one came to was seen.
  useCentralMove.getState().acts?.end();
  useCentralAsk.setState({ open: true, to });
}

/** Whether it can be changed now: from here, and with no other move under way. */
export const useCentralFree = (): boolean => useCentralMove(({ acts, move }) => acts !== null && (move === null || move.state === "done"));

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
