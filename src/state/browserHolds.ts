import { create } from "zustand";
import type { BrowserHold, Reload } from "../lib/browser/bridge";

/** The pages agents use, by page. Nothing while agents may not use the browser (browserForAgents.ts). */
export const useHolds = create<Record<string, BrowserHold>>()(() => ({}));

/** The pages an agent left a script in, by page: loaded again, or waiting for the person to say so. */
export const useLeftRunning = create<Record<string, Reload>>()(() => ({}));

/** One that only reads a page keeps nothing from the person. */
const drives = (hold: BrowserHold | undefined) => hold !== undefined && hold.acting && !hold.control;

/** Whether an agent has the page to itself: the person watches it, and takes it from its bar. */
export const isDriven = (id: string): boolean => drives(useHolds.getState()[id]);
export const useDriven = (id: string): boolean => useHolds((holds) => drives(holds[id]));
/** The session that is using a page, for its face on the tab. */
export const useDriver = (id: string): string | null => useHolds((holds) => (drives(holds[id]) ? holds[id]!.sessionId : null));
