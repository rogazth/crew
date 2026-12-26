import { activeTab, stripOf, useTabs } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** What the window's keys do in a file. */
export type FileControls = { save: () => void; find: () => void; replace: () => void; goToLine: () => void };

const shown = new Map<string, FileControls>();
/** By its tab's key, while its page shows. The answer ends it. */
export function controlFile(key: string, controls: FileControls): () => void {
  shown.set(key, controls);
  return () => {
    if (shown.get(key) === controls) shown.delete(key);
  };
}

/** Those of the file that is open on the side the person used last. */
export function fileInUse(): FileControls | null {
  const { activeId } = useWorkspaces.getState();
  const tab = activeTab(stripOf(useTabs.getState(), activeId));
  return (tab.kind === "file" && shown.get(tab.key)) || null;
}
