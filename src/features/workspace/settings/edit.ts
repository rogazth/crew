import { create } from "zustand";
import { keepThroughReload } from "../../../state/keepThroughReload";
import { closeSettings, goInSettings, openOver, useSettings } from "../../../state/settings";
import { tidyRule } from "../../../state/workspaceProfile";
import { escapeInside } from "../pages/inside";
import type { SectionId } from "./sections";

/** What is typed in the settings of a workspace and not saved: its name, what it is about, or a rule. */
export type Typed = { of: "name" | "description"; was: string; now: string } | { of: "rule"; /** Null: a new one. */ id: string | null; was: string; now: string };

type Edit = {
  typed: Typed | null;
  /** Where the person was going, asked whether to let go of it. */
  asking: (() => void) | null;
};

export const useEdit = create<Edit>()(() => ({ typed: null, asking: null }));

function isChanged(typed: Typed | null): boolean {
  if (!typed) return false;
  const tidy = typed.of === "rule" ? tidyRule : (text: string) => text.trim();
  return tidy(typed.now) !== tidy(typed.was);
}

keepThroughReload(
  "workspace-settings",
  () => (isChanged(useEdit.getState().typed) ? useEdit.getState().typed : null),
  // Once the name and the description were kept as one.
  (typed: Typed) => typeof typed.now === "string" && useEdit.setState({ typed }),
);

export const type = (typed: Typed | null) => useEdit.setState({ typed, asking: null });

/** Whether leaving would lose something. */
export const wouldLose = () => isChanged(useEdit.getState().typed);

/** Goes on, once there is nothing typed to lose. Whether it went at once. */
export function leaving(go: () => void): boolean {
  if (wouldLose()) {
    // If the person stays, they are back at what is typed, which is never inside of anything.
    if (useSettings.getState().inside !== null) goInSettings(null);
    useEdit.setState({ asking: go });
    return false;
  }
  type(null);
  go();
  return true;
}
export const stay = () => useEdit.setState({ asking: null });
export function discard() {
  const { asking } = useEdit.getState();
  type(null);
  asking?.();
}

export const openWorkspaceSettings = () => openOver("workspace");
export const goToSection = (section: SectionId) => void leaving(() => useSettings.setState({ section, inside: null, from: null }));
export function goBack() {
  if (escapeInside()) return;
  // One step out loses nothing.
  if (useSettings.getState().inside !== null) goInSettings(null);
  else leaving(closeSettings);
}
