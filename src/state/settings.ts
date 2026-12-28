import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { forgetDown } from "../lib/left";

/** The app's settings, which take the window's place, or those of the workspace on screen, over it. */
export type Over = "app" | "workspace";

type Settings = {
  open: boolean;
  /** The last one that did, which is still seen as it goes. */
  of: Over;
  /** Which of its sections, by its id (features/settings/sections.ts), or null for the first. */
  section: string | null;
  /** What is open inside the section, in its own words. */
  inside: string | null;
  /** What was just come back from there: the keys go to what opens it. */
  from: string | null;
  /** The machine it was opened from, for what each keeps of its own. Null: that of the workspace on screen. */
  envId: string | null;
  /** The workspace whose own settings the person came from for something new: it is put there, and they go back to it. */
  errand: string | null;
};

const SHUT = { open: false, section: null, inside: null, from: null, envId: null, errand: null };

/** All there was under them stays as it was. Kept for this window: a reload stays in them, and opening Crew again does not. */
export const useSettings = create<Settings>()(
  persist((): Settings => ({ ...SHUT, of: "app" }), {
    name: "crew:settings",
    storage: createJSONStorage(() => sessionStorage),
    // Until version 1 a workspace was made here too. Until 2, Devices was Machines and Phone.
    version: 2,
    migrate: () => ({ ...SHUT, of: "app" }) as const,
  }),
);

/** What is come back to is a list from what was opened in it: another section, or Settings opened again, start from their top. */
useSettings.subscribe((now, before) => {
  if (now.open !== before.open || now.of !== before.of || now.section !== before.section) forgetDown("settings");
  else if (now.inside !== before.inside && now.inside !== null) forgetDown("settings", "inside", now.inside);
});

/** With a name, whether it is that one. */
export const overIs = (of: Over): boolean => settingsOpen() && useSettings.getState().of === of;
export const settingsOpen = (): boolean => useSettings.getState().open;

/** Where the keys were as they opened: they go back there. */
let from: Element | null = null;
export const keysBeforeSettings = (): HTMLElement | null => (from instanceof HTMLElement && from !== document.body && from.isConnected ? from : null);

export function openSettings(section: string | null = null, envId: string | null = null) {
  openOver("app", { section, envId });
}

/** A workspace is only put on machines, which are some of the person's devices. */
const HERE: Readonly<Record<string, string>> = { devices: "machines" };

/** For something new of a section, from what is that same section in a workspace's settings. */
export const openForWorkspace = (errand: string, section: string, envId: string, inside: string | null = null) => openOver("app", { section, envId, inside, errand });

/** Back to them. `made`: what is there now because of it, which has the keys. */
export const backToWorkspace = (made: string | null = null) => {
  const { section } = useSettings.getState();
  openOver("workspace", { section: HERE[section ?? ""] ?? section, from: made });
};

export function openOver(of: Over, at: Partial<Pick<Settings, "section" | "envId" | "inside" | "errand" | "from">> = {}) {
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

/** One step out of them: to the workspace's, if they were opened from there. */
export const stepOutOfSettings = () => (useSettings.getState().errand === null ? void closeSettings() : backToWorkspace());

/** What was open stays, to be seen as it goes: whoever opens them again says where. */
export const closeSettings = () => settingsOpen() && useSettings.setState({ open: false });
export const goInSettings = (inside: string | null) => useSettings.setState((state) => ({ inside, from: inside === null ? state.inside : null }));
