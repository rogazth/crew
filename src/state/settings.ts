import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** What takes the window's place: the app's settings, those of the workspace on screen, or a workspace being made. */
export type Over = "app" | "workspace" | "new";

type Settings = {
  open: boolean;
  /** The last one that did, which is still seen as it goes. */
  of: Over;
  /** Which of its sections, by its id (features/settings/sections.ts), or null for the first. */
  section: string | null;
  /** What is open inside the section, in its own words. */
  inside: string | null;
  /** The machine it was opened from, for what each keeps of its own. Null: that of the workspace on screen. */
  envId: string | null;
};

const SHUT = { open: false, section: null, inside: null, envId: null };

/** Settings take the window's place, with all there was under them as it was. Kept for this window: a reload stays in them, and opening Crew again does not. */
export const useSettings = create<Settings>()(
  persist((): Settings => ({ ...SHUT, of: "app" }), {
    name: "crew:settings",
    storage: createJSONStorage(() => sessionStorage),
  }),
);

/** With a name, whether it is that one. */
export const overIs = (of: Over): boolean => settingsOpen() && useSettings.getState().of === of;
export const settingsOpen = (): boolean => useSettings.getState().open;

/** Where the keys were as they opened: they go back there. */
let from: Element | null = null;
export const keysBeforeSettings = (): HTMLElement | null => (from instanceof HTMLElement && from !== document.body && from.isConnected ? from : null);

export function openSettings(section: string | null = null, envId: string | null = null) {
  openOver("app", { section, envId });
}

export function openOver(of: Over, at: Partial<Pick<Settings, "section" | "envId">> = {}) {
  if (!settingsOpen()) from = document.activeElement;
  useSettings.setState({ ...SHUT, ...at, open: true, of });
}

/** Whoever has something typed that closing would lose: it answers whether it holds it, and asks. */
let hold: (() => boolean) | null = null;
export function holdSettings(holds: () => boolean): () => void {
  hold = holds;
  return () => void (hold === holds && (hold = null));
}
/** The person's way out, and whether it was open to them. */
export function leaveSettings(): boolean {
  if (hold?.()) return false;
  closeSettings();
  return true;
}

export const closeSettings = () => settingsOpen() && useSettings.setState(SHUT);
export const goInSettings = (inside: string | null) => useSettings.setState({ inside });
