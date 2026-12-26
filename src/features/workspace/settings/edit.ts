import { create } from "zustand";
import { keepThroughReload } from "../../../state/keepThroughReload";
import { closeSettings, goInSettings, openOver, useSettings } from "../../../state/settings";
import { tidyRule } from "../../../state/workspaceProfile";
import type { SectionId } from "./sections";

/** What is typed in the settings of a workspace and not saved: its name and what it is about, or a rule. */
export type Typed = { of: "general"; was: General; now: General } | { of: "rule"; /** Null: a new one. */ id: string | null; was: string; now: string };
export type General = { name: string; description: string };

type Edit = {
  typed: Typed | null;
  /** Where the person was going, asked whether to let go of it. */
  asking: (() => void) | null;
};

export const useEdit = create<Edit>()(() => ({ typed: null, asking: null }));

const isChanged = (typed: Typed | null): boolean => typed !== null && (typed.of === "general" ? JSON.stringify(typed.was) !== JSON.stringify(typed.now) : tidyRule(typed.now) !== tidyRule(typed.was));

keepThroughReload(
  "workspace-settings",
  () => (isChanged(useEdit.getState().typed) ? useEdit.getState().typed : null),
  (typed: Typed) => useEdit.setState({ typed }),
);

export const type = (typed: Typed | null) => useEdit.setState({ typed, asking: null });

/** Goes on, once there is nothing typed to lose. Whether it went at once. */
export function leaving(go: () => void): boolean {
  if (isChanged(useEdit.getState().typed)) {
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
export const goToSection = (section: SectionId) => void leaving(() => useSettings.setState({ section, inside: null }));
export const goBack = () => void leaving(() => (useSettings.getState().inside === null ? closeSettings() : goInSettings(null)));
