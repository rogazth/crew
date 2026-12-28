import { backToWorkspace, useSettings } from "../../state/settings";
import { useWorkspaces } from "../../state/workspaces";

/** The way back over a section's title, when the person came to it from a workspace's own settings. */
export function useBackToWorkspace(): { back?: { name: string; go: () => void } } {
  const errand = useSettings((state) => state.errand);
  const name = useWorkspaces((state) => state.list.find(({ id }) => id === errand)?.name);
  return errand === null ? {} : { back: { name: name ?? "Workspace settings", go: () => backToWorkspace() } };
}
