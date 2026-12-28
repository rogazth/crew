import { Suspense, useState } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import type { Shared } from "./sections";

const DIALOG = ahead(() => import("./WorkspaceDialog"));

/** The settings of the workspace on screen, over the window. `shared`: the sections that are the app's own settings seen from it. */
export function WorkspaceSettings({ shared }: { shared: Shared }) {
  const at = useWorkspaces((state) => state.activeId);
  const open = useSettings((state) => state.open && state.of === "workspace") && at !== null;
  // They are still seen as they go, and so may the workspace.
  const [seen, setSeen] = useState<string | null>(null);
  if (open && at !== seen) setSeen(at);
  useAhead(DIALOG);
  useAhead(shared.connectors);
  useAhead(shared.machines);
  return (
    seen && (
      <Suspense>
        <DIALOG.Part key={seen} open={open} workspaceId={seen} shared={shared} />
      </Suspense>
    )
  );
}
